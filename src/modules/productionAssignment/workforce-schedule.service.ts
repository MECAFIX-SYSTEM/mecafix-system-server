import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma, ProjectStatus, QcItemStatus, TaskType, UserRole } from '@prisma/client'
import { PrismaService } from '../../database/prisma.service'
import { fmtVn, rangesOverlap, taskStart } from '../door-assignments/door-assignment-schedule.util'
import {
  ACTIVE_TASK_STATUSES,
  DOOR_TASK_WORK_NAME,
  NO_APPOINTMENT_TASK_TYPES,
  isTaskLateStart,
  isTaskOverdue,
  startOfVnDay,
} from '../door-assignments/door-task.constants'
import { getAssignWindow, isStaleUnstartedTask } from './production-assignment.planner'
import { AutoAssignmentConfigService } from '../system-config/autoassignmentconfig.service'

const MINUTE_MS = 60_000
const DAY_MS = 86_400_000
const WORKFORCE_ROLES: UserRole[] = [
  UserRole.SURVEYOR,
  UserRole.WORKSHOP_FABRICATOR,
  UserRole.ON_SITE_INSTALLER,
  UserRole.QC_INSPECTOR,
]
const CUSTOMER_FACING: ReadonlySet<TaskType> = new Set<TaskType>([TaskType.SURVEY, TaskType.ON_SITE_INSTALLATION])

const TASK_SELECT = {
  id: true,
  assignedToId: true,
  taskType: true,
  status: true,
  startedAt: true,
  plannedStartAt: true,
  assignedAt: true,
  dueAt: true,
  project: { select: { id: true, code: true, name: true, status: true } },
  door: { select: { code: true } },
} satisfies Prisma.TaskSelect

type TaskRow = Prisma.TaskGetPayload<{ select: typeof TASK_SELECT }>

/** Task của chính người dùng kèm thông tin khách (dùng cho my-upcoming) */
const MY_TASK_SELECT = {
  ...TASK_SELECT,
  project: {
    select: {
      id: true,
      code: true,
      name: true,
      status: true,
      clientName: true,
      clientPhone: true,
      clientAddress: true,
    },
  },
} satisfies Prisma.TaskSelect

const QC_PROJECT_SELECT = {
  id: true,
  code: true,
  name: true,
  status: true,
  surveyQcId: true,
  productionQcId: true,
  installQcId: true,
  surveyScheduledAt: true,
  installScheduledAt: true,
  expectedDeliveryAt: true,
} satisfies Prisma.ProjectSelect

type QcDuty = {
  duty: 'SURVEY_QC' | 'PRODUCTION_QC' | 'INSTALL_QC'
  projectId: string
  projectCode: string
  projectName: string
  projectStatus: ProjectStatus
  from: Date | null
  to: Date | null
  overlapsWindow: boolean
  blocksSchedule: boolean
}

export interface WorkforceQuery {
  date?: string
  from?: string
  to?: string
  role?: UserRole
  onlyBusy?: boolean
}

// ---------------------------------------------------------------------------
// OVERVIEW: tổng quan lịch phân công + việc cần xử lý
// ---------------------------------------------------------------------------
const VN_OFFSET_MS = 7 * 3_600_000
const DEFAULT_OVERVIEW_DAYS = 7

/** YYYY-MM-DD theo giờ VN */
const dayKey = (d: Date) => new Date(startOfVnDay(d).getTime() + VN_OFFSET_MS).toISOString().slice(0, 10)

const OVERVIEW_TASK_SELECT = {
  ...TASK_SELECT,
  completedAt: true,
  assignedTo: { select: { id: true, fullName: true } },
} satisfies Prisma.TaskSelect

export type OverviewAlertType =
  | 'SURVEY_NO_SURVEYOR'
  | 'NO_CUTTER'
  | 'NO_PRODUCTION_QC'
  | 'FRAME_UNASSIGNED'
  | 'PRODUCTION_TOP_UP_FAILED'
  | 'NO_INSTALL_SCHEDULE'
  | 'INSTALL_DAY_NOT_READY'
  | 'SITE_UNASSIGNED'
  | 'TASK_OVERDUE'
  | 'TASK_LATE_START'

export interface OverviewAlert {
  level: 'RED' | 'YELLOW'
  type: OverviewAlertType
  projectId: string
  projectCode: string
  message: string
}

type OverviewItem = { at: Date } & Record<string, unknown>

@Injectable()
export class WorkforceScheduleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: AutoAssignmentConfigService,
  ) {}

  // ---------------------------------------------------------------------------
  // Tiện ích
  // ---------------------------------------------------------------------------
  private workNameOf(type: TaskType) {
    return type === TaskType.SURVEY
      ? 'khảo sát'
      : type === TaskType.CUT_ALUMINUM
        ? 'cắt nhôm'
        : (DOOR_TASK_WORK_NAME[type] ?? 'công việc')
  }

  /** Task có chiếm lịch trong [from, to) không (giống cách planner tính "bận": phải có dueAt) */
  private blocks(t: TaskRow, from: Date, to: Date) {
    return !!t.dueAt && rangesOverlap(from, to, taskStart(t), t.dueAt)
  }

  private mapTask(t: TaskRow) {
    const start = taskStart(t)
    return {
      taskId: t.id,
      projectId: t.project.id,
      projectCode: t.project.code,
      projectName: t.project.name,
      projectStatus: t.project.status,
      taskType: t.taskType,
      workName: this.workNameOf(t.taskType),
      doorCode: t.door?.code ?? null,
      status: t.status,
      isCustomerFacing: CUSTOMER_FACING.has(t.taskType),
      startedAt: t.startedAt,
      plannedStartAt: start,
      dueAt: t.dueAt,
      startText: fmtVn(start),
      dueText: t.dueAt ? fmtVn(t.dueAt) : null,
    }
  }

  private resolveWindow(q: WorkforceQuery) {
    if (q.from || q.to) {
      if (!q.from || !q.to) throw new BadRequestException('Phải truyền cả from và to.')
      const from = new Date(q.from)
      const to = new Date(q.to)
      if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
        throw new BadRequestException('from / to không phải thời điểm hợp lệ (ISO 8601).')
      }
      if (from.getTime() >= to.getTime()) throw new BadRequestException('from phải nhỏ hơn to.')
      if (to.getTime() - from.getTime() > 31 * DAY_MS) throw new BadRequestException('Khoảng xem tối đa 31 ngày.')
      return { from, to }
    }
    const base = q.date ? new Date(`${q.date}T00:00:00+07:00`) : new Date()
    if (Number.isNaN(base.getTime())) throw new BadRequestException('date không hợp lệ (YYYY-MM-DD).')
    const from = startOfVnDay(base)
    return { from, to: new Date(from.getTime() + DAY_MS) }
  }

  private async loadWorkers(role: UserRole) {
    const users = await this.prisma.user.findMany({
      where: { role, isActive: true },
      select: { id: true, fullName: true, phone: true },
      orderBy: { fullName: 'asc' },
    })
    if (users.length === 0) return []
    const tasks: TaskRow[] = await this.prisma.task.findMany({
      where: { assignedToId: { in: users.map((u) => u.id) }, status: { in: ACTIVE_TASK_STATUSES } },
      select: TASK_SELECT,
      orderBy: { plannedStartAt: 'asc' },
    })
    return users.map((u) => ({ ...u, tasks: tasks.filter((t) => t.assignedToId === u.id) }))
  }

  // ---------------------------------------------------------------------------
  // 1. Xem nhân sự đang làm dự án nào trong 1 ngày / 1 khoảng giờ
  // ---------------------------------------------------------------------------
  async getSchedule(q: WorkforceQuery) {
    if (q.role && !WORKFORCE_ROLES.includes(q.role)) {
      throw new BadRequestException(`role chỉ nhận: ${WORKFORCE_ROLES.join(', ')}.`)
    }
    const { from, to } = this.resolveWindow(q)
    const cfg = await this.configService.get()
    const roles = q.role ? [q.role] : WORKFORCE_ROLES

    const users = await this.prisma.user.findMany({
      where: { role: { in: roles }, isActive: true },
      select: { id: true, fullName: true, phone: true, role: true },
      orderBy: [{ role: 'asc' }, { fullName: 'asc' }],
    })
    const ids = users.map((u) => u.id)
    const qcIds = users.filter((u) => u.role === UserRole.QC_INSPECTOR).map((u) => u.id)

    // Prisma với `in: []` chỉ trả mảng rỗng nên không cần rẽ nhánh (rẽ nhánh với Promise.resolve([]) làm kiểu thành any)
    const tasks: TaskRow[] = await this.prisma.task.findMany({
      where: { assignedToId: { in: ids }, status: { in: ACTIVE_TASK_STATUSES } },
      select: TASK_SELECT,
      orderBy: { plannedStartAt: 'asc' },
    })

    const qcProjects = await this.prisma.project.findMany({
      where: {
        OR: [
          { surveyQcId: { in: qcIds }, status: { in: [ProjectStatus.SURVEYING, ProjectStatus.QUOTED] } },
          { productionQcId: { in: qcIds }, status: ProjectStatus.MANUFACTURING },
          {
            installQcId: { in: qcIds },
            status: { in: [ProjectStatus.MANUFACTURING, ProjectStatus.READY_TO_SHIP, ProjectStatus.INSTALLING] },
          },
        ],
      },
      select: QC_PROJECT_SELECT,
    })

    const workers = users.map((u) => {
      const mine = tasks.filter((t) => t.assignedToId === u.id)
      const inWindow = mine.filter((t) => this.blocks(t, from, to))

      // Việc của QC: đi đo, phụ trách sản xuất, nghiệm thu hiện trường
      const duties: QcDuty[] = []
      if (u.role === UserRole.QC_INSPECTOR) {
        for (const p of qcProjects) {
          const base = { projectId: p.id, projectCode: p.code, projectName: p.name, projectStatus: p.status }

          if (p.surveyQcId === u.id && (p.status === ProjectStatus.SURVEYING || p.status === ProjectStatus.QUOTED)) {
            const start = p.surveyScheduledAt
            const end = start ? new Date(start.getTime() + cfg.surveySlotLockMinutes * MINUTE_MS) : null
            const overlap = !!start && !!end && rangesOverlap(from, to, start, end)
            duties.push({
              duty: 'SURVEY_QC',
              ...base,
              from: start,
              to: end,
              overlapsWindow: overlap,
              blocksSchedule: overlap,
            })
          }

          if (p.productionQcId === u.id && p.status === ProjectStatus.MANUFACTURING) {
            // Phụ trách xuyên suốt sản xuất: không chặn lịch cứng, chỉ tính vào độ bận
            duties.push({
              duty: 'PRODUCTION_QC',
              ...base,
              from: null,
              to: null,
              overlapsWindow: true,
              blocksSchedule: false,
            })
          }

          if (p.installQcId === u.id && p.installScheduledAt && p.expectedDeliveryAt) {
            const overlap = rangesOverlap(from, to, p.installScheduledAt, p.expectedDeliveryAt)
            duties.push({
              duty: 'INSTALL_QC',
              ...base,
              from: p.installScheduledAt,
              to: p.expectedDeliveryAt,
              overlapsWindow: overlap,
              blocksSchedule: overlap,
            })
          }
        }
      }
      const dutiesInWindow = duties.filter((d) => d.overlapsWindow)
      // Việc xưởng (cắt, lắp khung) vẫn hiện trong danh sách nhưng không làm thợ "bận"
      const blockingInWindow = inWindow.filter((t) => !NO_APPOINTMENT_TASK_TYPES.includes(t.taskType))
      const isFree = blockingInWindow.length === 0 && !dutiesInWindow.some((d) => d.blocksSchedule)

      return {
        id: u.id,
        fullName: u.fullName,
        phone: u.phone,
        role: u.role,
        isFree,
        tasksInWindow: inWindow.map((t) => this.mapTask(t)),
        qcDuties: dutiesInWindow,
        otherActiveTasksOutsideWindow: mine.length - inWindow.length,
      }
    })

    const filtered = q.onlyBusy ? workers.filter((w) => !w.isFree) : workers
    const summary = roles.map((role) => {
      const list = workers.filter((w) => w.role === role)
      return {
        role,
        total: list.length,
        busy: list.filter((w) => !w.isFree).length,
        free: list.filter((w) => w.isFree).length,
      }
    })

    return {
      window: { from, to, fromText: fmtVn(from), toText: fmtVn(to) },
      summary,
      workers: filtered,
    }
  }

  // ---------------------------------------------------------------------------
  // 1b. TỔNG QUAN: lịch theo ngày (hôm nay + tương lai) và danh sách việc cần xử lý
  // ---------------------------------------------------------------------------
  async getOverview(q: Pick<WorkforceQuery, 'date' | 'from' | 'to'>) {
    const now = new Date()
    const todayStart = startOfVnDay(now)
    const { from, to } =
      q.date || q.from || q.to
        ? this.resolveWindow(q)
        : { from: todayStart, to: new Date(todayStart.getTime() + DEFAULT_OVERVIEW_DAYS * DAY_MS) }

    const inWindow = { gte: from, lt: to }
    const liveSiteStatuses = [ProjectStatus.MANUFACTURING, ProjectStatus.READY_TO_SHIP, ProjectStatus.INSTALLING]

    const [tasks, surveyConflicts, manufacturing, siteProjects, handovers] = await Promise.all([
      // Việc đang mở: nằm trong khoảng, hoặc đã quá hạn (dù nằm ngoài khoảng)
      this.prisma.task.findMany({
        where: {
          status: { in: ACTIVE_TASK_STATUSES },
          dueAt: { not: null },
          OR: [
            { dueAt: { lt: now } },
            { dueAt: { gt: from }, plannedStartAt: { lt: to } },
            { dueAt: { gt: from }, plannedStartAt: null, assignedAt: { lt: to } },
          ],
        },
        select: OVERVIEW_TASK_SELECT,
        orderBy: { plannedStartAt: 'asc' },
      }),
      // Ca đo chưa có người (không có task nên không nằm trong danh sách trên)
      this.prisma.project.findMany({
        where: {
          surveyorConflict: true,
          status: { in: [ProjectStatus.PENDING, ProjectStatus.SURVEYING] },
          surveyScheduledAt: inWindow,
        },
        select: { id: true, code: true, surveyScheduledAt: true },
      }),
      // Sản xuất: thiếu thợ cắt / QC / thợ lắp khung
      this.prisma.project.findMany({
        where: { status: ProjectStatus.MANUFACTURING },
        select: {
          id: true,
          code: true,
          isUrgent: true,
          productionQcId: true,
          productionAssignmentReport: true,
          doors: { select: { id: true, code: true, frameQcStatus: true } },
          tasks: {
            where: { taskType: { in: [TaskType.CUT_ALUMINUM, TaskType.FRAME_ASSEMBLY] } },
            select: { taskType: true, doorId: true, status: true, startedAt: true, dueAt: true },
          },
        },
      }),
      // Thi công: chưa có lịch chính thức, bộ cửa chưa có thợ, tới ngày mà chưa xuất xưởng
      this.prisma.project.findMany({
        where: { status: { in: liveSiteStatuses } },
        select: {
          id: true,
          code: true,
          status: true,
          hasFixedInstallTime: true,
          installScheduledAt: true,
          doors: { select: { id: true, code: true, siteQcStatus: true } },
          tasks: { where: { taskType: TaskType.ON_SITE_INSTALLATION }, select: { doorId: true } },
        },
      }),
      // Bàn giao trong khoảng
      this.prisma.project.findMany({
        where: {
          status: { in: [...liveSiteStatuses, ProjectStatus.QC_PASSED] },
          expectedDeliveryAt: inWindow,
        },
        select: { id: true, code: true, status: true, expectedDeliveryAt: true },
      }),
    ])

    // ---------------- Việc cần xử lý ----------------
    const alerts: OverviewAlert[] = []
    const alert = (a: OverviewAlert) => alerts.push(a)

    for (const p of surveyConflicts) {
      alert({
        level: 'RED',
        type: 'SURVEY_NO_SURVEYOR',
        projectId: p.id,
        projectCode: p.code,
        message: `Ca đo ${p.surveyScheduledAt ? fmtVn(p.surveyScheduledAt) : ''} chưa có người đo (trùng lịch).`,
      })
    }

    for (const p of manufacturing) {
      const cutTasks = p.tasks.filter((t) => t.taskType === TaskType.CUT_ALUMINUM)
      const framedDoorIds = new Set(
        p.tasks
          .filter((t) => t.taskType === TaskType.FRAME_ASSEMBLY && !isStaleUnstartedTask(t, now))
          .map((t) => t.doorId),
      )
      const missingFrame = p.doors
        .filter((d) => d.frameQcStatus !== QcItemStatus.PASSED && !framedDoorIds.has(d.id))
        .map((d) => d.code)
      const base = { projectId: p.id, projectCode: p.code }

      if (cutTasks.length === 0) alert({ ...base, level: 'RED', type: 'NO_CUTTER', message: 'Chưa có thợ cắt.' })
      if (!p.productionQcId) {
        alert({ ...base, level: 'YELLOW', type: 'NO_PRODUCTION_QC', message: 'Chưa có QC phụ trách sản xuất.' })
      }
      if (missingFrame.length > 0) {
        alert({
          ...base,
          level: 'RED',
          type: 'FRAME_UNASSIGNED',
          message: `Bộ chưa có thợ lắp khung: ${missingFrame.join(', ')}.`,
        })
      }
      const report = p.productionAssignmentReport
      const topUpError =
        report && typeof report === 'object' && !Array.isArray(report)
          ? (report as Record<string, unknown>).lastTopUpError
          : null
      if (typeof topUpError === 'string' && topUpError) {
        alert({ ...base, level: 'RED', type: 'PRODUCTION_TOP_UP_FAILED', message: `Tự bù thợ thất bại: ${topUpError}` })
      }
    }

    for (const p of siteProjects) {
      const base = { projectId: p.id, projectCode: p.code }
      if (!p.hasFixedInstallTime) {
        // Còn MANUFACTURING thì chưa cần lịch thi công; đã xong xưởng mà chưa có lịch là phải báo
        if (p.status !== ProjectStatus.MANUFACTURING) {
          alert({
            ...base,
            level: 'RED',
            type: 'NO_INSTALL_SCHEDULE',
            message: 'Đã xong xưởng nhưng chưa có lịch thi công chính thức.',
          })
        }
        continue
      }
      if (p.status === ProjectStatus.MANUFACTURING && p.installScheduledAt && p.installScheduledAt <= now) {
        alert({
          ...base,
          level: 'RED',
          type: 'INSTALL_DAY_NOT_READY',
          message: `Đã tới giờ thi công ${fmtVn(p.installScheduledAt)} nhưng xưởng chưa xuất (chưa READY_TO_SHIP).`,
        })
      }
      const hasSiteTask = new Set(p.tasks.map((t) => t.doorId))
      const missingSite = p.doors
        .filter((d) => d.siteQcStatus !== QcItemStatus.PASSED && !hasSiteTask.has(d.id))
        .map((d) => d.code)
      if (missingSite.length > 0) {
        alert({
          ...base,
          level: 'RED',
          type: 'SITE_UNASSIGNED',
          message: `Bộ chưa có thợ thi công: ${missingSite.join(', ')}.`,
        })
      }
    }

    // ---------------- Lịch theo ngày (giờ VN) ----------------
    const dayMap = new Map<string, OverviewItem[]>()
    const push = (date: Date, item: OverviewItem) => {
      const key = dayKey(date)
      dayMap.set(key, [...(dayMap.get(key) ?? []), item])
    }

    for (const t of tasks) {
      const start = taskStart(t)
      const overdue = isTaskOverdue(t, now)
      const lateStart = !overdue && isTaskLateStart(t, now)
      const doorPart = t.door ? ` bộ ${t.door.code}` : ''
      const workName = this.workNameOf(t.taskType)

      if (overdue) {
        alert({
          level: 'RED',
          type: 'TASK_OVERDUE',
          projectId: t.project.id,
          projectCode: t.project.code,
          message: `Việc ${workName}${doorPart} của ${t.assignedTo.fullName} đã quá hạn (${t.dueAt ? fmtVn(t.dueAt) : ''}).`,
        })
      } else if (lateStart) {
        alert({
          level: 'YELLOW',
          type: 'TASK_LATE_START',
          projectId: t.project.id,
          projectCode: t.project.code,
          message: `Việc ${workName}${doorPart} của ${t.assignedTo.fullName} đã quá giờ bắt đầu ${fmtVn(start)} mà chưa bắt đầu.`,
        })
      }

      // Việc bắt đầu trước khoảng xem (thường là việc quá hạn) được gom vào ngày đầu tiên của khoảng
      const carriedOver = start.getTime() < from.getTime()
      push(carriedOver ? from : start, {
        at: start,
        kind: 'TASK',
        taskId: t.id,
        taskType: t.taskType,
        workName,
        projectId: t.project.id,
        projectCode: t.project.code,
        projectName: t.project.name,
        projectStatus: t.project.status,
        doorCode: t.door?.code ?? null,
        worker: t.assignedTo,
        status: t.status,
        isCustomerFacing: CUSTOMER_FACING.has(t.taskType),
        plannedStartAt: start,
        dueAt: t.dueAt,
        startText: fmtVn(start),
        dueText: t.dueAt ? fmtVn(t.dueAt) : null,
        isOverdue: overdue,
        isLateStart: lateStart,
        carriedOver,
      })
    }

    for (const p of surveyConflicts) {
      if (!p.surveyScheduledAt) continue
      push(p.surveyScheduledAt, {
        at: p.surveyScheduledAt,
        kind: 'SURVEY_UNASSIGNED',
        projectId: p.id,
        projectCode: p.code,
        startText: fmtVn(p.surveyScheduledAt),
      })
    }

    for (const p of siteProjects) {
      if (p.hasFixedInstallTime && p.installScheduledAt && p.installScheduledAt >= from && p.installScheduledAt < to) {
        push(p.installScheduledAt, {
          at: p.installScheduledAt,
          kind: 'INSTALL_APPOINTMENT',
          projectId: p.id,
          projectCode: p.code,
          projectStatus: p.status,
          startText: fmtVn(p.installScheduledAt),
        })
      }
    }

    for (const p of handovers) {
      if (!p.expectedDeliveryAt) continue
      push(p.expectedDeliveryAt, {
        at: p.expectedDeliveryAt,
        kind: 'HANDOVER',
        projectId: p.id,
        projectCode: p.code,
        projectStatus: p.status,
        startText: fmtVn(p.expectedDeliveryAt),
      })
    }

    // ---------------- Tổng hợp ----------------
    const alertCounts: Partial<Record<OverviewAlertType, number>> = {}
    for (const a of alerts) alertCounts[a.type] = (alertCounts[a.type] ?? 0) + 1
    alerts.sort((a, b) => (a.level === b.level ? a.type.localeCompare(b.type) : a.level === 'RED' ? -1 : 1))

    return {
      window: { from, to, fromText: fmtVn(from), toText: fmtVn(to) },
      generatedAt: now,
      summary: {
        openTasks: tasks.length,
        redAlerts: alerts.filter((a) => a.level === 'RED').length,
        yellowAlerts: alerts.filter((a) => a.level === 'YELLOW').length,
        alertCounts,
        urgentProjects: manufacturing.filter((p) => p.isUrgent).map((p) => ({ id: p.id, code: p.code })),
      },
      attention: alerts,
      days: [...dayMap.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([day, items]) => ({
          day,
          isToday: day === dayKey(now),
          items: items.sort((a, b) => a.at.getTime() - b.at.getTime()),
        })),
    }
  }

  // ---------------------------------------------------------------------------
  // 1c. LỊCH SẮP TỚI CỦA CHÍNH MÌNH (thợ đo / thợ thi công / vệ sinh / QC), kể cả ngày tương lai
  // ---------------------------------------------------------------------------
  async myUpcoming(user: { id: string; role: UserRole }, q: Pick<WorkforceQuery, 'date' | 'from' | 'to'>) {
    const now = new Date()
    const todayStart = startOfVnDay(now)
    const { from, to } =
      q.date || q.from || q.to
        ? this.resolveWindow(q)
        : { from: todayStart, to: new Date(todayStart.getTime() + DEFAULT_OVERVIEW_DAYS * DAY_MS) }
    const cfg = await this.configService.get()

    // Việc có lịch hẹn của chính mình (cắt nhôm / lắp khung là việc xưởng, không có hẹn nên bỏ qua)
    const tasks = await this.prisma.task.findMany({
      where: {
        assignedToId: user.id,
        status: { in: ACTIVE_TASK_STATUSES },
        taskType: { notIn: NO_APPOINTMENT_TASK_TYPES },
        dueAt: { not: null, gt: from },
        OR: [{ plannedStartAt: { lt: to } }, { plannedStartAt: null, assignedAt: { lt: to } }],
      },
      select: MY_TASK_SELECT,
      orderBy: { plannedStartAt: 'asc' },
    })

    const dayMap = new Map<string, OverviewItem[]>()
    const push = (date: Date, item: OverviewItem) => {
      const key = dayKey(date.getTime() < from.getTime() ? from : date)
      dayMap.set(key, [...(dayMap.get(key) ?? []), item])
    }

    for (const t of tasks) {
      const start = taskStart(t)
      const warnings: string[] = []
      if (
        t.taskType === TaskType.ON_SITE_INSTALLATION &&
        t.project.status !== ProjectStatus.READY_TO_SHIP &&
        t.project.status !== ProjectStatus.INSTALLING
      ) {
        warnings.push('Xưởng chưa xuất (chưa READY_TO_SHIP). Nếu lo không kịp lịch hãy báo chủ xưởng sớm.')
      }
      push(start, {
        at: start,
        kind: 'TASK',
        ...this.mapTask(t),
        client: {
          name: t.project.clientName,
          phone: t.project.clientPhone,
          address: t.project.clientAddress,
        },
        warnings,
      })
    }

    // QC: ca đo đi cùng + công trình nghiệm thu hiện trường
    if (user.role === UserRole.QC_INSPECTOR) {
      const projects = await this.prisma.project.findMany({
        where: {
          OR: [
            {
              surveyQcId: user.id,
              status: { in: [ProjectStatus.PENDING, ProjectStatus.SURVEYING] },
              surveyScheduledAt: { gte: from, lt: to },
            },
            {
              installQcId: user.id,
              status: { in: [ProjectStatus.MANUFACTURING, ProjectStatus.READY_TO_SHIP, ProjectStatus.INSTALLING] },
              installScheduledAt: { lt: to },
              expectedDeliveryAt: { gt: from },
            },
          ],
        },
        select: {
          ...QC_PROJECT_SELECT,
          clientName: true,
          clientPhone: true,
          clientAddress: true,
        },
      })
      for (const p of projects) {
        const client = { name: p.clientName, phone: p.clientPhone, address: p.clientAddress }
        const base = { projectId: p.id, projectCode: p.code, projectName: p.name, projectStatus: p.status, client }

        if (
          p.surveyQcId === user.id &&
          p.surveyScheduledAt &&
          p.surveyScheduledAt >= from &&
          p.surveyScheduledAt < to
        ) {
          const end = new Date(p.surveyScheduledAt.getTime() + cfg.surveySlotLockMinutes * MINUTE_MS)
          push(p.surveyScheduledAt, {
            at: p.surveyScheduledAt,
            kind: 'QC_SURVEY',
            ...base,
            startText: fmtVn(p.surveyScheduledAt),
            endText: fmtVn(end),
            warnings: [],
          })
        }
        if (p.installQcId === user.id && p.installScheduledAt && p.expectedDeliveryAt) {
          const notReady =
            p.status === ProjectStatus.MANUFACTURING
              ? ['Xưởng chưa xuất (chưa READY_TO_SHIP). Nếu lo không kịp lịch hãy báo chủ xưởng sớm.']
              : []
          push(p.installScheduledAt, {
            at: p.installScheduledAt,
            kind: 'QC_INSTALL',
            ...base,
            startText: fmtVn(p.installScheduledAt),
            endText: fmtVn(p.expectedDeliveryAt),
            warnings: notReady,
          })
        }
      }
    }

    // Số liên hệ chủ xưởng để gọi báo trước
    const owners = await this.prisma.user.findMany({
      where: { role: UserRole.SHOP_OWNER, isActive: true },
      select: { id: true, fullName: true, phone: true },
      orderBy: { fullName: 'asc' },
    })

    const days = [...dayMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, items]) => ({
        day,
        isToday: day === dayKey(now),
        items: items.sort((a, b) => a.at.getTime() - b.at.getTime()),
      }))

    return {
      window: { from, to, fromText: fmtVn(from), toText: fmtVn(to) },
      generatedAt: now,
      total: days.reduce((s, d) => s + d.items.length, 0),
      owners,
      days,
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Chẩn đoán vì sao tự phân công sản xuất báo thiếu người
  //    (tính lại ĐÚNG các khung giờ mà ProductionAssignmentService.run() dùng)
  // ---------------------------------------------------------------------------
  async diagnoseProduction(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
        manufacturingDeadline: true,
        installScheduledAt: true,
        surveyQcId: true,
        productionQcId: true,
        productionAssignmentReport: true,
        doors: { select: { id: true, code: true, frameQcStatus: true }, orderBy: { code: 'asc' } },
      },
    })
    if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')

    const now = new Date()
    const issues: string[] = []
    const head = {
      project: { id: project.id, code: project.code, name: project.name, status: project.status },
      now,
      issues,
      lastReport: project.productionAssignmentReport,
    }

    if (project.status !== ProjectStatus.MANUFACTURING) {
      issues.push(`Dự án đang ở ${project.status}, run() chỉ chạy khi MANUFACTURING.`)
    }
    if (!project.manufacturingDeadline) {
      issues.push('Dự án chưa có hạn chót xưởng (manufacturingDeadline).')
      return { ...head, plan: null, cutters: [], frameInstallers: [], frameSlots: [], qc: null }
    }

    const factoryDeadline = project.manufacturingDeadline
    const installAt = project.installScheduledAt
    // Việc lắp khung phải xong trước giờ thi công: giờ thi công sớm hơn hạn chót xưởng thì lấy giờ thi công
    const usesInstallLimit = !!installAt && installAt.getTime() < factoryDeadline.getTime()
    const deadline = usesInstallLimit && installAt ? installAt : factoryDeadline

    if (deadline.getTime() - now.getTime() < 2 * MINUTE_MS) {
      issues.push(
        `Hạn chót hiệu lực ${fmtVn(deadline)}${usesInstallLimit ? ' (lấy theo giờ thi công)' : ''} đã qua hoặc còn dưới 2 phút, hệ thống không chia được khung giờ.`,
      )
      return {
        ...head,
        plan: { factoryDeadline, effectiveDeadline: deadline, usesInstallLimit },
        cutters: [],
        frameInstallers: [],
        frameSlots: [],
        qc: null,
      }
    }

    const shiftCfg = await this.configService.get()
    const win = getAssignWindow(now, deadline, shiftCfg.workDayStart, shiftCfg.workDayEnd)
    if (!win) {
      issues.push('Hạn chót đã qua hoặc còn dưới 2 phút, hệ thống không tạo được khung giờ.')
      return {
        ...head,
        plan: { factoryDeadline, effectiveDeadline: deadline, usesInstallLimit },
        cutters: [],
        frameInstallers: [],
        frameSlots: [],
        qc: null,
      }
    }
    const windowText = `${fmtVn(win.start)} - ${fmtVn(win.end)}`

    const [cutTask, frameTasks] = await Promise.all([
      this.prisma.task.findFirst({
        where: { projectId, taskType: TaskType.CUT_ALUMINUM },
        orderBy: { assignedAt: 'desc' },
        select: { dueAt: true },
      }),
      this.prisma.task.findMany({
        where: { projectId, taskType: TaskType.FRAME_ASSEMBLY, doorId: { not: null } },
        select: { doorId: true, status: true, startedAt: true, dueAt: true },
      }),
    ])

    // ---------------- Thợ cắt: không xét trùng giờ, chỉ cần có tài khoản ----------------
    const fabricators = await this.loadWorkers(UserRole.WORKSHOP_FABRICATOR)
    const cutters = fabricators.map((w) => ({
      id: w.id,
      fullName: w.fullName,
      phone: w.phone,
      activeTaskCount: w.tasks.length,
      isFree: true,
      blockers: [] as ReturnType<WorkforceScheduleService['mapTask']>[],
    }))
    if (!cutTask && fabricators.length === 0) {
      issues.push('Chưa có tài khoản thợ cắt (WORKSHOP_FABRICATOR) nào đang hoạt động.')
    }

    // ---------------- Thợ lắp khung: mọi bộ cùng khung [bắt đầu, hạn chót] ----------------
    const hasFrame = new Set(frameTasks.filter((t) => !isStaleUnstartedTask(t, now)).map((t) => t.doorId))
    const doorsToAssign = project.doors.filter((d) => d.frameQcStatus !== QcItemStatus.PASSED && !hasFrame.has(d.id))
    const installers = await this.loadWorkers(UserRole.ON_SITE_INSTALLER)
    if (doorsToAssign.length > 0 && installers.length === 0) {
      issues.push('Chưa có tài khoản thợ lắp (ON_SITE_INSTALLER) nào đang hoạt động.')
    }
    const codes = doorsToAssign.map((d) => d.code)
    const frameInstallers = installers.map((w) => ({
      id: w.id,
      fullName: w.fullName,
      phone: w.phone,
      activeTaskCount: w.tasks.length,
      freeForAllSlots: true,
      freeSlots: codes,
      blockedSlots: [] as string[],
      blockers: [] as ReturnType<WorkforceScheduleService['mapTask']>[],
    }))
    const windowMinutes = Math.floor((win.end.getTime() - win.start.getTime()) / MINUTE_MS)
    const frameSlots = doorsToAssign.map((d) => ({
      doorCode: d.code,
      start: win.start,
      end: win.end,
      minutes: windowMinutes,
      freeInstallers: installers.map((i) => i.fullName),
    }))

    // ---------------- QC ----------------
    const qcs = await this.prisma.user.findMany({
      where: { role: UserRole.QC_INSPECTOR, isActive: true },
      select: { id: true, fullName: true, phone: true },
      orderBy: { fullName: 'asc' },
    })
    const qcLoad = await this.prisma.project.groupBy({
      by: ['productionQcId'],
      where: { status: ProjectStatus.MANUFACTURING, productionQcId: { in: qcs.map((q) => q.id) } },
      _count: { _all: true },
    })
    const loadMap = new Map(qcLoad.map((r) => [r.productionQcId, r._count._all]))
    if (qcs.length === 0) issues.push('Chưa có tài khoản QC (QC_INSPECTOR) nào đang hoạt động.')

    return {
      ...head,
      plan: {
        factoryDeadline,
        effectiveDeadline: deadline,
        usesInstallLimit,
        window: { start: win.start, end: win.end, text: windowText },
        alreadyHasCutter: !!cutTask,
        doorsNeedingFrameWorker: doorsToAssign.map((d) => d.code),
      },
      cutters,
      frameSlots,
      frameInstallers,
      qc: {
        currentProductionQcId: project.productionQcId,
        surveyQcId: project.surveyQcId,
        candidates: qcs.map((q) => ({
          ...q,
          manufacturingProjectsInCharge: loadMap.get(q.id) ?? 0,
          isSurveyQcOfThisProject: q.id === project.surveyQcId,
        })),
      },
    }
  }
}
