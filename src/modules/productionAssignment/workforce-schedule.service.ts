import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma, ProjectStatus, QcItemStatus, TaskType, UserRole } from '@prisma/client'
import { PrismaService } from '../../database/prisma.service'
import { fmtVn, rangesOverlap, taskStart } from '../door-assignments/door-assignment-schedule.util'
import { ACTIVE_TASK_STATUSES, DOOR_TASK_WORK_NAME, startOfVnDay } from '../door-assignments/door-task.constants'
import {
  buildFrameSlots,
  getFrameDayWindow,
  isStaleUnstartedTask,
  splitManufacturingWindow,
} from './production-assignment.planner'
import { AutoAssignmentConfigService } from '../system-config/autoassignmentconfig.service'

const MINUTE_MS = 60_000
const DAY_MS = 86_400_000
const SURVEY_SLOT_MINUTES = 180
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
            const end = start ? new Date(start.getTime() + SURVEY_SLOT_MINUTES * MINUTE_MS) : null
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
      const isFree = inWindow.length === 0 && !dutiesInWindow.some((d) => d.blocksSchedule)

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

    const plan = splitManufacturingWindow(now, deadline)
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

    // ---------------- Thợ cắt ----------------
    const fabricators = await this.loadWorkers(UserRole.WORKSHOP_FABRICATOR)
    const cutters = fabricators.map((w) => {
      const blockers = w.tasks.filter((t) => this.blocks(t, plan.cuttingStart, plan.cuttingEnd))
      return {
        id: w.id,
        fullName: w.fullName,
        phone: w.phone,
        activeTaskCount: w.tasks.length,
        isFree: blockers.length === 0,
        blockers: blockers.map((t) => this.mapTask(t)),
      }
    })
    const cutWindowText = `${fmtVn(plan.cuttingStart)} - ${fmtVn(plan.cuttingEnd)}`
    if (!cutTask) {
      if (fabricators.length === 0) {
        issues.push('Chưa có tài khoản thợ cắt (WORKSHOP_FABRICATOR) nào đang hoạt động.')
      } else if (!cutters.some((c) => c.isFree)) {
        issues.push(
          `Cả ${cutters.length} thợ cắt đều có việc trùng khung cắt ${cutWindowText}. Xem cutters[].blockers.`,
        )
      }
    }

    // ---------------- Thợ lắp khung ----------------
    const hasFrame = new Set(frameTasks.filter((t) => !isStaleUnstartedTask(t, now)).map((t) => t.doorId))
    const doorsToAssign = project.doors.filter((d) => d.frameQcStatus !== QcItemStatus.PASSED && !hasFrame.has(d.id))
    const frameStart = cutTask ? (cutTask.dueAt && cutTask.dueAt > now ? cutTask.dueAt : now) : plan.frameStart
    // Chỉ phân công trong ca hôm nay (giống ProductionAssignmentService.run)
    const shiftCfg = await this.configService.get()
    const dayWindow =
      doorsToAssign.length > 0 && frameStart.getTime() < deadline.getTime()
        ? getFrameDayWindow(now, frameStart, deadline, shiftCfg.workDayStart, shiftCfg.workDayEnd)
        : null
    const slots = dayWindow ? buildFrameSlots(dayWindow.start, dayWindow.end, doorsToAssign) : null

    let frameInstallers: unknown[] = []
    let frameSlots: { doorCode: string; start: Date; end: Date; minutes: number; freeInstallers: string[] }[] = []

    if (doorsToAssign.length > 0) {
      if (!dayWindow) {
        issues.push(
          'Hôm nay không còn khung giờ lắp khung (hết ca hoặc chưa tới giờ lắp khung). Không phải lỗi thiếu người, các bộ chưa xong tự phân công vào ngày làm việc sau.',
        )
      } else if (!slots) {
        issues.push(
          `Quỹ giờ ca hôm nay (${fmtVn(dayWindow.start)} - ${fmtVn(dayWindow.end)}) không đủ chia cho ${doorsToAssign.length} bộ cửa.`,
        )
      } else {
        const installers = await this.loadWorkers(UserRole.ON_SITE_INSTALLER)
        if (installers.length === 0) {
          issues.push('Chưa có tài khoản thợ lắp (ON_SITE_INSTALLER) nào đang hoạt động.')
        }
        const evaluated = installers.map((w) => {
          const perSlot = slots.map((s) => ({
            doorCode: s.doorCode,
            free: !w.tasks.some((t) => this.blocks(t, s.start, s.end)),
          }))
          const blockers = w.tasks.filter((t) => this.blocks(t, frameStart, deadline))
          return {
            id: w.id,
            fullName: w.fullName,
            phone: w.phone,
            activeTaskCount: w.tasks.length,
            freeForAllSlots: perSlot.every((x) => x.free),
            freeSlots: perSlot.filter((x) => x.free).map((x) => x.doorCode),
            blockedSlots: perSlot.filter((x) => !x.free).map((x) => x.doorCode),
            blockers: blockers.map((t) => this.mapTask(t)),
          }
        })
        frameInstallers = evaluated
        frameSlots = slots.map((s) => ({
          doorCode: s.doorCode,
          start: s.start,
          end: s.end,
          minutes: s.minutes,
          freeInstallers: evaluated.filter((e) => e.freeSlots.includes(s.doorCode)).map((e) => e.fullName),
        }))
        const noOne = frameSlots.filter((s) => s.freeInstallers.length === 0).map((s) => s.doorCode)
        if (installers.length > 0 && noOne.length > 0) {
          issues.push(`Không thợ lắp nào rảnh cho các bộ: ${noOne.join(', ')}. Xem frameInstallers[].blockers.`)
        }
      }
    }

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
        cutting: { start: plan.cuttingStart, end: plan.cuttingEnd, text: cutWindowText },
        frame: { start: frameStart, end: deadline, text: `${fmtVn(frameStart)} - ${fmtVn(deadline)}` },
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
