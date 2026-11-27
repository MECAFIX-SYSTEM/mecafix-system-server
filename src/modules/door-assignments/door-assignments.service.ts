/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common'
import { GlassOrderStatus, Prisma, ProjectStatus, QcItemStatus, TaskStatus, TaskType, UserRole } from '@prisma/client'
import { PrismaService } from '../../database/prisma.service'
import { NotificationsService } from '../notifications/notifications.service'
import { QcEvidenceStorageService } from '../qc/qc-evidence-storage.service'
import { getAssignmentDurationMinutes } from '../projects/assignment-duration.util'
import { AssignDoorsDto } from './dto/assign-doors.dto'
import { UpdateProjectScheduleDto } from './dto/update-project-schedule.dto'
import {
  ACTIVE_TASK_STATUSES,
  AssignKind,
  CLEANING_PROJECT_STATUSES,
  DOOR_TASK_PLANNING_STATUSES,
  DOOR_TASK_TYPES,
  DOOR_TASK_WORK_NAME,
  TASK_TYPE_TO_KIND,
  getStartGate, // [SỬA] thêm import
  isTaskLateStart,
  isTaskOverdue,
} from './door-task.constants'
import {
  ProjectSchedule,
  assertScheduleChain,
  assertWithinWorkHours,
  fmtVn,
  getKindWindow,
  rangesOverlap,
  taskStart,
} from './door-assignment-schedule.util'

import {
  compareSiteTasks,
  computeSiteProgress,
  readNearPercent,
  sitePriorityRank,
} from '../productionAssignment/site-progress.util'
import { loadWorkHours, workingSecondsBetween } from '../productionAssignment/working-time.util'

export type { AssignKind }

const INSTALLER_ROLE = UserRole.ON_SITE_INSTALLER

/** Sai lệch đồng hồ cho phép khi so "giờ bắt đầu không được ở quá khứ" */
const START_TOLERANCE_MS = 60_000
const MAX_CONFLICTS_IN_MESSAGE = 10

const KIND_CONFIG: Record<AssignKind, { taskType: TaskType; label: string }> = {
  FRAME: { taskType: TaskType.FRAME_ASSEMBLY, label: 'lắp khung' },
  SITE: { taskType: TaskType.ON_SITE_INSTALLATION, label: 'thi công (khung + kính) tại công trình' },
  CLEANING: { taskType: TaskType.HANDOVER_CLEANING, label: 'vệ sinh bàn giao' },
}

const ASSIGN_AUDIT_ACTION: Record<AssignKind, string> = {
  FRAME: 'ASSIGN_DOOR_FRAME_ASSEMBLY',
  SITE: 'ASSIGN_DOOR_SITE_INSTALLATION',
  CLEANING: 'ASSIGN_DOOR_HANDOVER_CLEANING',
}

const SCHEDULE_SELECT = {
  id: true,
  code: true,
  status: true,
  createdAt: true,
  surveyScheduledAt: true,
  installScheduledAt: true,
  expectedDeliveryAt: true,
} satisfies Prisma.ProjectSelect

type TaskWithWorker = Prisma.TaskGetPayload<{ include: { assignedTo: { select: { id: true; fullName: true } } } }>

export type PlanAction = 'CREATE' | 'REASSIGN'

/** 1 dòng lịch dự kiến trả về cho FE (dùng cho cả dryRun và giao thật) */
export interface PlanSummaryRow {
  doorCode: string
  installerName: string
  action: PlanAction
  plannedStartAt: Date
  dueAt: Date
  durationMinutes: number
}

interface PlanRow {
  doorId: string
  doorCode: string
  installerId: string
  installerName: string
  durationMinutes: number
  start: Date
  end: Date
  latest: TaskWithWorker | null
}

const isSerializationFailure = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034'

@Injectable()
export class DoorAssignmentsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    @Inject(forwardRef(() => NotificationsService))
    private readonly notificationsService?: NotificationsService,
    @Optional()
    @Inject(forwardRef(() => QcEvidenceStorageService))
    private readonly evidenceStorage?: QcEvidenceStorageService,
  ) {}

  /**
- project.assignedInstallers = các thợ đang có task theo bộ cửa.
- Luôn suy ra từ Task, không giao tay, để các API xem theo project vẫn chạy đúng.
   */
  private async syncProjectInstallers(tx: Prisma.TransactionClient, projectId: string) {
    const rows = await tx.task.findMany({
      where: {
        projectId,
        doorId: { not: null },
        taskType: { in: DOOR_TASK_TYPES },
      },
      select: { assignedToId: true },
      distinct: ['assignedToId'],
    })
    await tx.project.update({
      where: { id: projectId },
      data: { assignedInstallers: { set: rows.map((r) => ({ id: r.assignedToId })) } },
    })
  }

  /** Dùng ngoài service (VD sau khi gỡ task lắp khung) */
  async syncInstallers(projectId: string) {
    await this.prisma.$transaction((tx) => this.syncProjectInstallers(tx, projectId))
  }

  // ---------------------------------------------------------------------------
  // MỐC THỜI GIAN CỦA DỰ ÁN (ngày tạo, ngày hẹn đo, ngày hẹn thi công, ngày bàn giao)
  // ---------------------------------------------------------------------------

  private scheduleView(p: ProjectSchedule & { id: string; code: string; status: ProjectStatus }) {
    const win = (kind: AssignKind) => {
      const w = getKindWindow(kind, p)
      return { from: w.earliest, to: w.latest, missing: w.missing }
    }
    return {
      projectId: p.id,
      projectCode: p.code,
      projectStatus: p.status,
      createdAt: p.createdAt,
      surveyScheduledAt: p.surveyScheduledAt,
      installScheduledAt: p.installScheduledAt,
      handoverAt: p.expectedDeliveryAt,
      isComplete: !!(p.surveyScheduledAt && p.installScheduledAt && p.expectedDeliveryAt),
      // from = null nghĩa là chỉ cần không ở quá khứ (giờ bắt đầu >= bây giờ)
      windows: { frame: win('FRAME'), site: win('SITE'), cleaning: win('CLEANING') },
    }
  }

  async getSchedule(projectId: string) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: SCHEDULE_SELECT })
    if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    return this.scheduleView(project)
  }

  async updateSchedule(projectId: string, dto: UpdateProjectScheduleDto, ownerId: string) {
    if (
      dto.surveyScheduledAt === undefined &&
      dto.installScheduledAt === undefined &&
      dto.expectedDeliveryAt === undefined
    ) {
      throw new BadRequestException(
        'Phải truyền ít nhất một mốc: surveyScheduledAt, installScheduledAt hoặc expectedDeliveryAt.',
      )
    }

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const project = await tx.project.findUnique({ where: { id: projectId }, select: SCHEDULE_SELECT })
          if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')
          if (project.status === ProjectStatus.HANDED_OVER) {
            throw new BadRequestException('Công trình đã bàn giao, không thể đổi mốc thời gian.')
          }
          const productionStatuses: ProjectStatus[] = [
            ProjectStatus.MANUFACTURING,
            ProjectStatus.READY_TO_SHIP,
            ProjectStatus.INSTALLING,
          ]
          if (dto.installScheduledAt && productionStatuses.includes(project.status)) {
            throw new BadRequestException(
              'Dự án đã chốt sản xuất, đổi giờ thi công phải dùng PATCH /install-assignment/projects/{id}/schedule (có kiểm tra trùng ca).',
            )
          }

          const next: ProjectSchedule = {
            createdAt: project.createdAt,
            surveyScheduledAt: dto.surveyScheduledAt ? new Date(dto.surveyScheduledAt) : project.surveyScheduledAt,
            installScheduledAt: dto.installScheduledAt ? new Date(dto.installScheduledAt) : project.installScheduledAt,
            expectedDeliveryAt: dto.expectedDeliveryAt ? new Date(dto.expectedDeliveryAt) : project.expectedDeliveryAt,
          }
          assertScheduleChain(next)

          const wh = await loadWorkHours(tx)
          if (dto.surveyScheduledAt) assertWithinWorkHours(next.surveyScheduledAt as Date, wh, 'Giờ hẹn đo')
          if (dto.installScheduledAt) assertWithinWorkHours(next.installScheduledAt as Date, wh, 'Giờ hẹn thi công')

          // Mốc mới không được làm các việc ĐÃ xếp lịch rơi ra ngoài khung giờ của giai đoạn
          // (task cũ chưa có plannedStartAt được bỏ qua)
          const activeTasks = await tx.task.findMany({
            where: {
              projectId,
              doorId: { not: null },
              taskType: { in: DOOR_TASK_TYPES },
              status: { in: ACTIVE_TASK_STATUSES },
              plannedStartAt: { not: null },
            },
            include: { door: { select: { code: true } } },
          })
          const violations: string[] = []
          for (const t of activeTasks) {
            const kind = TASK_TYPE_TO_KIND[t.taskType]
            if (!kind || !t.plannedStartAt || !t.dueAt) continue
            const w = getKindWindow(kind, next)
            if (w.missing.length > 0) continue
            const name = `${DOOR_TASK_WORK_NAME[t.taskType]} bộ ${t.door?.code}`
            if (t.status === TaskStatus.TODO && w.earliest && t.plannedStartAt < w.earliest) {
              violations.push(`${name} bắt đầu ${fmtVn(t.plannedStartAt)}, sớm hơn mốc mới ${fmtVn(w.earliest)}`)
            }
            if (w.latest && t.dueAt > w.latest) {
              violations.push(`${name} kết thúc ${fmtVn(t.dueAt)}, muộn hơn mốc mới ${fmtVn(w.latest)}`)
            }
          }
          if (violations.length > 0) {
            const shown = violations.slice(0, MAX_CONFLICTS_IN_MESSAGE).join('; ')
            const more =
              violations.length > MAX_CONFLICTS_IN_MESSAGE
                ? ` và ${violations.length - MAX_CONFLICTS_IN_MESSAGE} việc khác`
                : ''
            throw new ConflictException(
              `Không đổi được mốc thời gian vì ${violations.length} việc đã xếp lịch sẽ bị lệch: ${shown}${more}. ` +
                'Hãy giao lại các việc đó (giai đoạn cần dời) trước.',
            )
          }

          const updated = await tx.project.update({
            where: { id: projectId },
            data: {
              surveyScheduledAt: next.surveyScheduledAt,
              installScheduledAt: next.installScheduledAt,
              expectedDeliveryAt: next.expectedDeliveryAt,
            },
            select: SCHEDULE_SELECT,
          })

          await tx.auditLog.create({
            data: {
              userId: ownerId,
              action: 'UPDATE_PROJECT_SCHEDULE',
              targetEntity: 'Project',
              targetId: projectId,
              metaData: {
                before: {
                  surveyScheduledAt: project.surveyScheduledAt?.toISOString() ?? null,
                  installScheduledAt: project.installScheduledAt?.toISOString() ?? null,
                  expectedDeliveryAt: project.expectedDeliveryAt?.toISOString() ?? null,
                },
                after: {
                  surveyScheduledAt: next.surveyScheduledAt?.toISOString() ?? null,
                  installScheduledAt: next.installScheduledAt?.toISOString() ?? null,
                  expectedDeliveryAt: next.expectedDeliveryAt?.toISOString() ?? null,
                },
              },
            },
          })

          return { message: 'Đã cập nhật mốc thời gian dự án', schedule: this.scheduleView(updated) }
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      )
    } catch (error) {
      if (isSerializationFailure(error)) {
        throw new ConflictException('Dữ liệu vừa thay đổi, hãy tải lại và thử lại.')
      }
      throw error
    }
  }

  // ---------------------------------------------------------------------------
  // CHỦ XƯỞNG GIAO VIỆC THEO TỪNG BỘ CỬA (nhiều thợ, mỗi bộ 1 thợ + 1 khung giờ)
  // ---------------------------------------------------------------------------
  async assign(projectId: string, kind: AssignKind, dto: AssignDoorsDto, ownerId: string) {
    const cfg = KIND_CONFIG[kind]
    const doorIds = dto.assignments.map((a) => a.doorId)
    if (new Set(doorIds).size !== doorIds.length) {
      throw new BadRequestException('Mỗi bộ cửa chỉ được giao cho 1 thợ trong cùng một lần gửi.')
    }

    // Validate thời lượng trước khi mở transaction
    const items = dto.assignments.map((a) => ({
      doorId: a.doorId,
      installerId: a.installerId,
      durationMinutes: getAssignmentDurationMinutes(a),
      requestedStart: a.plannedStartAt ? new Date(a.plannedStartAt) : null,
    }))
    const now = new Date()

    let result: {
      dryRun: boolean
      projectCode: string
      installerIds: string[]
      tasks: Prisma.TaskGetPayload<object>[]
      plans: PlanSummaryRow[]
    }

    try {
      result = await this.prisma.$transaction(
        async (tx) => {
          // 1. Dự án + mốc thời gian
          const project = await tx.project.findUnique({ where: { id: projectId }, select: SCHEDULE_SELECT })
          if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')

          const allowed = DOOR_TASK_PLANNING_STATUSES[kind]
          if (!allowed.includes(project.status)) {
            throw new BadRequestException(
              `Chỉ giao việc ${cfg.label} khi dự án ở trạng thái ${allowed.join(' / ')} (hiện tại: ${project.status}).`,
            )
          }

          const window = getKindWindow(kind, project)
          if (window.missing.length > 0) {
            throw new BadRequestException(
              `Chưa thể xếp lịch ${cfg.label}: dự án chưa có mốc ${window.missing.join(', ')}. ` +
                'Hãy gọi PATCH /door-assignments/projects/{projectId}/schedule trước.',
            )
          }

          // 2. Bộ cửa
          const doors = await tx.door.findMany({
            where: { projectId, id: { in: doorIds } },
            select: { id: true, code: true, frameQcStatus: true, siteQcStatus: true, handoverQcStatus: true },
          })
          if (doors.length !== doorIds.length) throw new BadRequestException('Có bộ cửa không thuộc dự án này.')
          const doorMap = new Map(doors.map((d) => [d.id, d]))

          // Chỉ chặn bộ đã đạt QC của chính giai đoạn đó. Điều kiện "giai đoạn trước đã xong"
          // được kiểm ở lúc thợ bắt đầu / báo xong, nên cho phép xếp lịch trước.
          for (const door of doors) {
            if (kind === 'FRAME' && door.frameQcStatus === QcItemStatus.PASSED) {
              throw new BadRequestException(`Bộ cửa ${door.code} đã QC khung đạt, không cần giao lắp khung nữa.`)
            }
            if (kind === 'SITE' && door.siteQcStatus === QcItemStatus.PASSED) {
              throw new BadRequestException(`Bộ cửa ${door.code} đã nghiệm thu lắp đặt đạt.`)
            }
            if (kind === 'CLEANING' && door.handoverQcStatus === QcItemStatus.PASSED) {
              throw new BadRequestException(`Bộ cửa ${door.code} đã nghiệm thu vệ sinh đạt.`)
            }
          }

          // 3. Thợ
          const installerIds = [...new Set(items.map((a) => a.installerId))]
          const installers = await tx.user.findMany({
            where: { id: { in: installerIds }, role: INSTALLER_ROLE, isActive: true },
            select: { id: true, fullName: true },
          })
          if (installers.length !== installerIds.length) {
            throw new BadRequestException('Có thợ không tồn tại, không hoạt động hoặc sai role.')
          }
          const installerMap = new Map(installers.map((u) => [u.id, u]))

          // 4. Task hiện hành của từng bộ cửa (cùng giai đoạn) và task thi công (để vệ sinh nối tiếp sau)
          const existing = await tx.task.findMany({
            where: { projectId, doorId: { in: doorIds }, taskType: cfg.taskType },
            orderBy: { assignedAt: 'desc' },
            include: { assignedTo: { select: { id: true, fullName: true } } },
          })
          const latestByDoor = new Map<string, TaskWithWorker>()
          for (const t of existing) {
            if (t.doorId && !latestByDoor.has(t.doorId)) latestByDoor.set(t.doorId, t)
          }

          const siteDueByDoor = new Map<string, Date>()
          if (kind === 'CLEANING') {
            const siteTasks = await tx.task.findMany({
              where: { projectId, doorId: { in: doorIds }, taskType: TaskType.ON_SITE_INSTALLATION },
              orderBy: { assignedAt: 'desc' },
              select: { doorId: true, status: true, dueAt: true },
            })
            const seen = new Set<string>()
            for (const t of siteTasks) {
              if (!t.doorId || seen.has(t.doorId)) continue
              seen.add(t.doorId)
              // Thi công chưa xong thì vệ sinh phải bắt đầu sau hạn thi công
              if (t.status !== TaskStatus.DONE && t.dueAt) siteDueByDoor.set(t.doorId, t.dueAt)
            }
          }

          // 5. Tính khung giờ từng bộ cửa
          const floorBase = new Date(Math.max(now.getTime(), window.earliest?.getTime() ?? 0))
          const cursor = new Map<string, Date>() // thợ -> giờ kết thúc việc trước đó trong request này
          const plans: PlanRow[] = []
          const errors: string[] = []

          for (const item of items) {
            const door = doorMap.get(item.doorId)
            const installer = installerMap.get(item.installerId)
            const latest = latestByDoor.get(item.doorId) ?? null

            if (latest) {
              if (latest.status === TaskStatus.DONE) {
                throw new ConflictException(`Bộ cửa ${door.code}: việc ${cfg.label} đã hoàn thành.`)
              }
              // Chỉ đổi người / gia hạn khi chưa bắt đầu hoặc đang chờ làm lại
              const canReassign =
                (latest.status === TaskStatus.TODO && !latest.startedAt) || latest.status === TaskStatus.REWORK
              if (!canReassign) {
                throw new ConflictException(
                  `Bộ cửa ${door.code}: thợ đã bắt đầu làm, không thể đổi người hoặc gia hạn.`,
                )
              }
            }

            const siteDue = siteDueByDoor.get(item.doorId) ?? null
            let floor = floorBase
            if (siteDue && siteDue.getTime() > floor.getTime()) floor = siteDue

            let start: Date
            if (item.requestedStart) {
              start = item.requestedStart
            } else if (latest?.plannedStartAt && latest.plannedStartAt.getTime() >= now.getTime()) {
              // Giao lại: giữ nguyên khung giờ cũ, không để hạn trôi theo giờ bấm giao
              start = latest.plannedStartAt
            } else {
              const c = cursor.get(item.installerId)
              start = c && c.getTime() > floor.getTime() ? c : floor
            }
            const end = new Date(start.getTime() + item.durationMinutes * 60_000)

            if (start.getTime() < now.getTime() - START_TOLERANCE_MS) {
              errors.push(`Bộ cửa ${door.code}: giờ bắt đầu ${fmtVn(start)} đã ở quá khứ.`)
            }
            if (window.earliest && start < window.earliest) {
              errors.push(
                `Bộ cửa ${door.code}: ${cfg.label} không được bắt đầu trước ${fmtVn(window.earliest)} (ngày hẹn thi công).`,
              )
            }
            if (siteDue && start < siteDue) {
              errors.push(
                `Bộ cửa ${door.code}: vệ sinh phải bắt đầu sau khi thi công xong (hạn thi công ${fmtVn(siteDue)}).`,
              )
            }
            if (window.latest && end > window.latest) {
              const limitName = kind === 'FRAME' ? 'ngày hẹn thi công' : 'ngày bàn giao'
              errors.push(
                `Bộ cửa ${door.code}: kết thúc ${fmtVn(end)} vượt ${limitName} ${fmtVn(window.latest)}. ` +
                  'Hãy giảm thời lượng, đổi giờ bắt đầu hoặc dời mốc dự án.',
              )
            }

            const prevCursor = cursor.get(item.installerId)
            if (!prevCursor || end > prevCursor) cursor.set(item.installerId, end)

            plans.push({
              doorId: item.doorId,
              doorCode: door.code,
              installerId: item.installerId,
              installerName: installer.fullName,
              durationMinutes: item.durationMinutes,
              start,
              end,
              latest,
            })
          }
          if (errors.length > 0) throw new BadRequestException(errors)

          // 6. Trùng giờ trong chính request này (cùng một thợ)
          const conflicts: string[] = []
          // Lắp khung là việc xưởng: nhiều bộ của cùng một thợ được phép chung khung giờ.
          // Chỉ SITE / CLEANING mới chặn trùng giờ trong cùng request.
          if (kind !== 'FRAME') {
            const byInstaller = new Map<string, PlanRow[]>()
            for (const p of plans) {
              const list = byInstaller.get(p.installerId) ?? []
              list.push(p)
              byInstaller.set(p.installerId, list)
            }
            for (const rows of byInstaller.values()) {
              rows.sort((a, b) => a.start.getTime() - b.start.getTime())
              let longest = rows[0]
              for (let i = 1; i < rows.length; i++) {
                if (rangesOverlap(rows[i].start, rows[i].end, longest.start, longest.end)) {
                  conflicts.push(
                    `Thợ ${rows[i].installerName}: bộ ${longest.doorCode} (${fmtVn(longest.start)} - ${fmtVn(longest.end)}) ` +
                      `trùng giờ với bộ ${rows[i].doorCode} (${fmtVn(rows[i].start)} - ${fmtVn(rows[i].end)})`,
                  )
                }
                if (rows[i].end > longest.end) longest = rows[i]
              }
            }
          }

          // 7. Trùng giờ với việc đã có của thợ (mọi dự án), trừ chính các task đang được giao lại
          const excludeIds = plans.map((p) => p.latest?.id).filter((id): id is string => !!id)
          const busy = await tx.task.findMany({
            where: {
              assignedToId: { in: installerIds },
              doorId: { not: null },
              taskType: { in: [TaskType.ON_SITE_INSTALLATION, TaskType.HANDOVER_CLEANING] },
              status: { in: ACTIVE_TASK_STATUSES },
              dueAt: { not: null },
              ...(excludeIds.length > 0 && { id: { notIn: excludeIds } }),
            },
            include: {
              door: { select: { code: true } },
              project: { select: { code: true } },
            },
          })
          for (const p of plans) {
            for (const b of busy) {
              if (b.assignedToId !== p.installerId || !b.dueAt) continue
              // Lắp khung là việc xưởng, không có lịch hẹn: không xét trùng giờ với việc nào
              if (kind === 'FRAME') continue
              const bStart = taskStart(b)
              if (rangesOverlap(p.start, p.end, bStart, b.dueAt)) {
                conflicts.push(
                  `Thợ ${p.installerName} đã có việc ${DOOR_TASK_WORK_NAME[b.taskType]} bộ ${b.door?.code} ` +
                    `(${b.project.code}) từ ${fmtVn(bStart)} đến ${fmtVn(b.dueAt)}, trùng với bộ ${p.doorCode} ` +
                    `(${fmtVn(p.start)} - ${fmtVn(p.end)})`,
                )
              }
            }
          }
          if (conflicts.length > 0) {
            const shown = conflicts.slice(0, MAX_CONFLICTS_IN_MESSAGE)
            if (conflicts.length > MAX_CONFLICTS_IN_MESSAGE) {
              shown.push(`... và ${conflicts.length - MAX_CONFLICTS_IN_MESSAGE} xung đột khác`)
            }
            throw new ConflictException(shown)
          }

          const planSummary: PlanSummaryRow[] = plans.map((p) => ({
            doorCode: p.doorCode,
            installerName: p.installerName,
            action: p.latest ? 'REASSIGN' : 'CREATE',
            plannedStartAt: p.start,
            dueAt: p.end,
            durationMinutes: p.durationMinutes,
          }))

          if (dto.dryRun) {
            return { dryRun: true, projectCode: project.code, installerIds, tasks: [], plans: planSummary }
          }

          // 8. Ghi DB
          const tasks: Prisma.TaskGetPayload<object>[] = []
          for (const p of plans) {
            if (p.latest) {
              const updated = await tx.task.updateMany({
                where: {
                  id: p.latest.id,
                  assignedToId: p.latest.assignedToId,
                  status: p.latest.status,
                  startedAt: p.latest.startedAt,
                },
                data: {
                  assignedToId: p.installerId,
                  assignedAt: now,
                  plannedStartAt: p.start,
                  dueAt: p.end,
                  overdueNotifiedAt: null,
                  startOverdueNotifiedAt: null,
                },
              })
              if (updated.count !== 1) {
                throw new ConflictException(`Bộ cửa ${p.doorCode}: task vừa thay đổi, hãy tải lại.`)
              }
              tasks.push(await tx.task.findUniqueOrThrow({ where: { id: p.latest.id } }))
              await tx.auditLog.create({
                data: {
                  userId: ownerId,
                  action: 'REASSIGN_DOOR_WORK_TASK',
                  targetEntity: 'Task',
                  targetId: p.latest.id,
                  metaData: {
                    projectId,
                    doorId: p.doorId,
                    doorCode: p.doorCode,
                    taskType: cfg.taskType,
                    previousAssignedToId: p.latest.assignedTo.id,
                    previousPlannedStartAt: p.latest.plannedStartAt?.toISOString() ?? null,
                    previousDueAt: p.latest.dueAt?.toISOString() ?? null,
                    assignedToId: p.installerId,
                    status: p.latest.status,
                    plannedStartAt: p.start.toISOString(),
                    dueAt: p.end.toISOString(),
                  },
                },
              })
            } else {
              tasks.push(
                await tx.task.create({
                  data: {
                    projectId,
                    doorId: p.doorId,
                    assignedToId: p.installerId,
                    taskType: cfg.taskType,
                    status: TaskStatus.TODO,
                    assignedAt: now,
                    plannedStartAt: p.start,
                    dueAt: p.end,
                  },
                }),
              )
            }
          }

          await this.syncProjectInstallers(tx, projectId)

          // Giao vệ sinh đầu tiên: dự án đã QC lắp đặt đạt hết thì sang HANDING_OVER
          const projectStatus: ProjectStatus = project.status
          await tx.auditLog.create({
            data: {
              userId: ownerId,
              action: ASSIGN_AUDIT_ACTION[kind],
              targetEntity: 'Project',
              targetId: projectId,
              metaData: {
                projectStatus,
                assignments: plans.map((p) => ({
                  doorCode: p.doorCode,
                  installerName: p.installerName,
                  previousInstallerId: p.latest?.assignedTo.id ?? null,
                  previousInstallerName: p.latest?.assignedTo.fullName ?? null,
                  taskId: p.latest?.id ?? tasks.find((t) => t.doorId === p.doorId)?.id ?? null,
                  plannedStartAt: p.start.toISOString(),
                  dueAt: p.end.toISOString(),
                  durationMinutes: p.durationMinutes,
                  durationHours: p.durationMinutes / 60,
                })),
              },
            },
          })

          return { dryRun: false, projectCode: project.code, installerIds, tasks, plans: planSummary }
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      )
    } catch (error) {
      if (isSerializationFailure(error)) {
        throw new ConflictException('Có người vừa thay đổi lịch của dự án hoặc của thợ, hãy tải lại và giao lại.')
      }
      throw error
    }

    if (result.dryRun) {
      return {
        message: `Kiểm tra hợp lệ ${result.plans.length} bộ cửa (${cfg.label}). Chưa ghi dữ liệu.`,
        dryRun: true,
        plans: result.plans,
      }
    }

    for (const userId of result.installerIds) {
      void this.notificationsService
        ?.notifyProjectAssigned({ userId, role: INSTALLER_ROLE, projectCode: result.projectCode, projectId })
        .catch(() => undefined)
    }

    return {
      message: `Đã giao ${result.tasks.length} bộ cửa (${cfg.label})`,
      dryRun: false,
      tasks: result.tasks,
      plans: result.plans,
    }
  }

  // ---------------------------------------------------------------------------
  // CHỦ XƯỞNG / QC XEM TỪNG BỘ CỬA ĐANG GIAO CHO AI
  // ---------------------------------------------------------------------------
  async listByProject(projectId: string) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: SCHEDULE_SELECT })
    if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')

    const [doors, tasks] = await Promise.all([
      this.prisma.door.findMany({
        where: { projectId },
        orderBy: { code: 'asc' },
        select: {
          id: true,
          code: true,
          doorType: true,
          frameQcStatus: true,
          siteQcStatus: true,
          handoverQcStatus: true,
        },
      }),
      this.prisma.task.findMany({
        where: {
          projectId,
          doorId: { not: null },
          taskType: { in: DOOR_TASK_TYPES },
        },
        orderBy: { assignedAt: 'desc' },
        include: { assignedTo: { select: { id: true, fullName: true, phone: true } } },
      }),
    ])

    const now = new Date()
    const pick = (doorId: string, type: TaskType) => {
      const t = tasks.find((x) => x.doorId === doorId && x.taskType === type)
      return t ? { ...t, isOverdue: isTaskOverdue(t, now), isLateStart: isTaskLateStart(t, now) } : null
    }

    const rows = doors.map((d) => ({
      ...d,
      frameAssembly: pick(d.id, TaskType.FRAME_ASSEMBLY),
      siteInstallation: pick(d.id, TaskType.ON_SITE_INSTALLATION),
      cleaning: pick(d.id, TaskType.HANDOVER_CLEANING),
    }))

    return {
      project: { id: project.id, code: project.code, status: project.status },
      schedule: this.scheduleView(project),
      summary: {
        totalDoors: rows.length,
        frameUnassigned: rows.filter((r) => !r.frameAssembly && r.frameQcStatus !== QcItemStatus.PASSED).length,
        siteUnassigned: rows.filter((r) => !r.siteInstallation && r.siteQcStatus !== QcItemStatus.PASSED).length,
        // Bộ chưa vệ sinh đạt và chưa giao ai (xếp lịch trước được, không cần chờ nghiệm thu lắp đặt)
        cleaningUnassigned: rows.filter((r) => r.handoverQcStatus !== QcItemStatus.PASSED && !r.cleaning).length,
      },
      doors: rows,
    }
  }

  // ---------------------------------------------------------------------------
  // THỢ XEM VIỆC CỦA MÌNH (chỉ bộ cửa được giao cho mình), xếp theo giờ bắt đầu
  // ---------------------------------------------------------------------------
  async myTasks(userId: string, projectId?: string) {
    const tasks = await this.prisma.task.findMany({
      where: {
        assignedToId: userId,
        doorId: { not: null },
        taskType: { in: DOOR_TASK_TYPES },
        ...(projectId && { projectId }),
      },
      orderBy: [{ plannedStartAt: { sort: 'asc', nulls: 'last' } }, { dueAt: 'asc' }],
      include: {
        door: {
          select: {
            id: true,
            code: true,
            doorType: true,
            rawWidth: true,
            rawHeight: true,
            frameQcStatus: true,
            siteQcStatus: true,
            handoverQcStatus: true,
            surveyImageKey: true,
          },
        },
        project: {
          select: {
            id: true,
            code: true,
            name: true,
            status: true,
            clientAddress: true,
            isUrgent: true,
            installScheduledAt: true,
            expectedDeliveryAt: true,
            autoAssignmentConfigSnapshot: true,
          },
        },
      },
    })
    const now = new Date()

    // Tiến độ thi công theo dự án: tổng số bộ cửa và số bộ thợ đã báo xong (task thi công DONE)
    const projectIds = [...new Set(tasks.map((t) => t.projectId))]
    const doorTotals = projectIds.length
      ? await this.prisma.door.groupBy({
          by: ['projectId'],
          where: { projectId: { in: projectIds } },
          _count: { _all: true },
        })
      : []
    const siteDone = projectIds.length
      ? await this.prisma.task.groupBy({
          by: ['projectId'],
          where: {
            projectId: { in: projectIds },
            taskType: TaskType.ON_SITE_INSTALLATION,
            status: TaskStatus.DONE,
            doorId: { not: null },
          },
          _count: { _all: true },
        })
      : []
    const totalByProject = new Map(doorTotals.map((r) => [r.projectId, r._count._all]))
    const doneByProject = new Map(siteDone.map((r) => [r.projectId, r._count._all]))

    const rows = tasks.map((t) => {
      const { autoAssignmentConfigSnapshot, installScheduledAt, expectedDeliveryAt, isUrgent, ...projectInfo } =
        t.project
      const isSite = t.taskType === TaskType.ON_SITE_INSTALLATION
      const siteProgress = isSite
        ? computeSiteProgress({
            now,
            installAt: installScheduledAt,
            handoverAt: expectedDeliveryAt,
            totalDoors: totalByProject.get(t.projectId) ?? 0,
            doneDoors: doneByProject.get(t.projectId) ?? 0,
            nearPercent: readNearPercent(autoAssignmentConfigSnapshot),
          })
        : null
      const progressLevel = siteProgress?.level ?? 'NORMAL'

      // [SỬA] Cổng bắt đầu: thi công theo NGÀY hẹn thi công + dự án đã xuất xưởng; việc khác theo giờ từng bộ
      const gate = getStartGate(
        {
          status: t.status,
          taskType: t.taskType,
          plannedStartAt: isSite ? (installScheduledAt ?? t.plannedStartAt) : t.plannedStartAt,
        },
        now,
      )
      const isStartable = t.status === TaskStatus.TODO || t.status === TaskStatus.REWORK
      const projectReady =
        t.project.status === ProjectStatus.READY_TO_SHIP || t.project.status === ProjectStatus.INSTALLING
      // Lắp khung (sản xuất): không có lịch hẹn, chỉ cần dự án đang MANUFACTURING (khớp startWorkTask)
      const isFrame = t.taskType === TaskType.FRAME_ASSEMBLY
      const frameReady = t.project.status === ProjectStatus.MANUFACTURING
      const startGate = {
        canStartNow:
          isStartable && (isSite ? projectReady && !gate.isBeforeStartDay : isFrame ? frameReady : gate.canStartNow),
        isBeforeStartDay: gate.isBeforeStartDay,
        startDayOpensAt: gate.startDayOpensAt,
        startsInSeconds: gate.startsInSeconds,
        blockedReason: !isStartable
          ? null
          : isSite && !projectReady
            ? 'Dự án chưa xuất xưởng (chưa READY_TO_SHIP)'
            : isFrame && !frameReady
              ? 'Dự án chưa ở giai đoạn sản xuất (MANUFACTURING)'
              : gate.isBeforeStartDay
                ? 'Chưa tới ngày hẹn'
                : !isSite && !gate.canStartNow
                  ? 'Chưa tới giờ hẹn'
                  : null,
      }

      return {
        ...t,
        project: { ...projectInfo, isUrgent, installScheduledAt, expectedDeliveryAt },
        isOverdue: isTaskOverdue(t, now),
        isLateStart: isTaskLateStart(t, now),
        startGate, // [SỬA] field mới
        siteProgress,
        progressLevel,
        priorityRank: sitePriorityRank({ status: t.status, isUrgent, progressLevel }),
      }
    })

    // Chưa tới NGÀY hẹn (giờ VN) thì thợ chưa thấy task
    const visibleRows = rows.filter((r) => !r.startGate.isBeforeStartDay)

    const enrichedRows = await Promise.all(
      visibleRows.map(async (row) => {
        if (!row.door) return row
        const surveyImageUrl =
          row.door.surveyImageKey && this.evidenceStorage
            ? await this.evidenceStorage.createDownloadUrl(row.projectId, row.door.surveyImageKey).catch(() => null)
            : null
        return {
          ...row,
          door: {
            ...row.door,
            surveyImageUrl,
          },
        }
      }),
    )

    // Khẩn cấp / đang làm dở > Đơn gấp > Sắp tới hạn > giờ hẹn gần nhất > đã xong
    return enrichedRows.sort((a, b) =>
      compareSiteTasks(
        { rank: a.priorityRank, plannedStartAt: a.plannedStartAt, dueAt: a.dueAt },
        { rank: b.priorityRank, plannedStartAt: b.plannedStartAt, dueAt: b.dueAt },
      ),
    )
  }

  // ---------------------------------------------------------------------------
  // LỊCH CỦA 1 THỢ (chủ xưởng xem trước khi giao để tránh trùng giờ)
  // ---------------------------------------------------------------------------
  async installerSchedule(installerId: string, from?: string, to?: string) {
    const parse = (v: string | undefined, name: string) => {
      if (!v) return undefined
      const d = new Date(v)
      if (Number.isNaN(d.getTime())) throw new BadRequestException(`${name} không phải thời điểm hợp lệ (ISO 8601).`)
      return d
    }
    const fromDate = parse(from, 'from')
    const toDate = parse(to, 'to')
    if (fromDate && toDate && fromDate >= toDate) throw new BadRequestException('from phải nhỏ hơn to.')

    const installer = await this.prisma.user.findFirst({
      where: { id: installerId, role: INSTALLER_ROLE },
      select: { id: true, fullName: true, phone: true, isActive: true },
    })
    if (!installer) throw new NotFoundException('Không tìm thấy thợ')

    const and: Prisma.TaskWhereInput[] = []
    if (fromDate) and.push({ dueAt: { gte: fromDate } })
    if (toDate)
      and.push({ OR: [{ plannedStartAt: { lte: toDate } }, { plannedStartAt: null, assignedAt: { lte: toDate } }] })

    const tasks = await this.prisma.task.findMany({
      where: {
        assignedToId: installerId,
        doorId: { not: null },
        taskType: { in: DOOR_TASK_TYPES },
        status: { in: ACTIVE_TASK_STATUSES },
        ...(and.length > 0 && { AND: and }),
      },
      orderBy: [{ plannedStartAt: { sort: 'asc', nulls: 'last' } }, { dueAt: 'asc' }],
      include: {
        door: { select: { id: true, code: true } },
        project: { select: { id: true, code: true, name: true } },
      },
    })
    const now = new Date()
    return {
      installer,
      total: tasks.length,
      tasks: tasks.map((t) => ({
        ...t,
        startAt: taskStart(t),
        isOverdue: isTaskOverdue(t, now),
        isLateStart: isTaskLateStart(t, now),
      })),
    }
  }

  // ---------------------------------------------------------------------------
  // THỢ THI CÔNG BÁO XONG 1 BỘ CỬA (khung + kính). Lắp khung dùng markDoorAssembled.
  // ---------------------------------------------------------------------------
  async completeSiteTask(taskId: string, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const task = await tx.task.findUnique({
        where: { id: taskId },
        include: { door: { select: { id: true, code: true } }, project: { select: { code: true, status: true } } },
      })
      if (!task || task.taskType !== TaskType.ON_SITE_INSTALLATION || !task.doorId) {
        throw new NotFoundException('Không tìm thấy task thi công')
      }
      if (task.assignedToId !== userId) throw new ForbiddenException('Task này không được giao cho bạn.')
      if (task.status !== TaskStatus.IN_PROGRESS) {
        throw new BadRequestException('Bạn cần bấm bắt đầu task trước khi báo hoàn thành.')
      }
      if (task.project.status !== ProjectStatus.INSTALLING) {
        throw new BadRequestException('Chỉ báo hoàn thành khi dự án đang ở INSTALLING.')
      }

      // Bộ cửa = khung + kính: kính của bộ này phải đã về (QC kính đạt) mới vào kính được
      const glass = await tx.doorGlassItem.findMany({
        where: { projectId: task.projectId, doorId: task.doorId },
        select: { id: true, glassLabel: true, status: true },
      })
      if (glass.length === 0) throw new BadRequestException(`Bộ cửa ${task.door?.code} chưa có kính nào được đặt.`)
      const undelivered = glass.filter((g) => g.status !== GlassOrderStatus.DELIVERED)
      if (undelivered.length > 0) {
        throw new BadRequestException(
          `Bộ cửa ${task.door?.code} còn kính chưa về: ${undelivered.map((g) => g.glassLabel).join(', ')}`,
        )
      }

      const completedAt = new Date()
      const wh = await loadWorkHours(tx)
      const durationSeconds = task.startedAt
        ? task.durationSeconds + workingSecondsBetween(task.startedAt, completedAt, wh)
        : task.durationSeconds

      const updated = await tx.task.updateMany({
        where: { id: taskId, assignedToId: userId, status: TaskStatus.IN_PROGRESS },
        data: { status: TaskStatus.DONE, completedAt, completedQuota: 1, durationSeconds },
      })
      if (updated.count !== 1) throw new ConflictException('Task vừa thay đổi, hãy tải lại.')

      await tx.doorGlassItem.updateMany({
        where: { projectId: task.projectId, doorId: task.doorId },
        data: { isInstalled: true },
      })
      // Bộ từng bị QC trả về: làm lại xong thì về PENDING chờ QC chấm lại
      await tx.door.update({
        where: { id: task.doorId },
        data: { siteQcStatus: QcItemStatus.PENDING, siteQcFailReason: null },
      })

      const isLate = !!task.dueAt && completedAt > task.dueAt
      await tx.auditLog.create({
        data: {
          userId,
          action: 'COMPLETE_DOOR_SITE_INSTALLATION',
          targetEntity: 'Door',
          targetId: task.doorId,
          metaData: { projectId: task.projectId, doorCode: task.door?.code, durationSeconds, isLate },
        },
      })

      return {
        message: `Đã báo thi công xong bộ cửa ${task.door?.code} (khung + kính), chờ QC nghiệm thu.`,
        taskId,
        durationSeconds,
        isLate,
      }
    })
  }

  // ---------------------------------------------------------------------------
  // THỢ BÁO ĐÃ VỆ SINH XONG 1 BỘ CỬA, CHỜ QC NGHIỆM THU VỆ SINH
  // ---------------------------------------------------------------------------
  async completeCleaningTask(taskId: string, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const task = await tx.task.findUnique({
        where: { id: taskId },
        include: {
          door: { select: { id: true, code: true, siteQcStatus: true, handoverQcStatus: true } },
          project: { select: { code: true, status: true } },
        },
      })
      if (!task || task.taskType !== TaskType.HANDOVER_CLEANING || !task.doorId) {
        throw new NotFoundException('Không tìm thấy task vệ sinh bàn giao')
      }
      if (task.assignedToId !== userId) throw new ForbiddenException('Task này không được giao cho bạn.')
      if (task.status !== TaskStatus.IN_PROGRESS) {
        throw new BadRequestException('Bạn cần bấm bắt đầu task trước khi báo hoàn thành.')
      }
      if (!CLEANING_PROJECT_STATUSES.includes(task.project.status)) {
        throw new BadRequestException(
          `Chỉ báo hoàn thành vệ sinh khi dự án ở ${CLEANING_PROJECT_STATUSES.join(' / ')} (hiện tại: ${task.project.status}).`,
        )
      }
      if (task.door?.siteQcStatus !== QcItemStatus.PASSED) {
        throw new BadRequestException(`Bộ cửa ${task.door?.code} chưa nghiệm thu lắp đặt đạt.`)
      }

      const completedAt = new Date()
      const wh = await loadWorkHours(tx)
      const durationSeconds = task.startedAt
        ? task.durationSeconds + workingSecondsBetween(task.startedAt, completedAt, wh)
        : task.durationSeconds

      const updated = await tx.task.updateMany({
        where: { id: taskId, assignedToId: userId, status: TaskStatus.IN_PROGRESS },
        data: { status: TaskStatus.DONE, completedAt, completedQuota: 1, durationSeconds },
      })
      if (updated.count !== 1) throw new ConflictException('Task vừa thay đổi, hãy tải lại.')

      // Báo xong (kể cả làm lại sau khi QC trả về): về PENDING chờ QC chấm lại
      await tx.door.update({
        where: { id: task.doorId },
        data: { handoverQcStatus: QcItemStatus.PENDING, handoverQcFailReason: null },
      })

      const isLate = !!task.dueAt && completedAt > task.dueAt
      await tx.auditLog.create({
        data: {
          userId,
          action: 'COMPLETE_DOOR_HANDOVER_CLEANING',
          targetEntity: 'Door',
          targetId: task.doorId,
          metaData: { projectId: task.projectId, doorCode: task.door?.code, durationSeconds, isLate },
        },
      })

      return {
        message: `Đã báo vệ sinh xong bộ cửa ${task.door?.code}, chờ QC nghiệm thu vệ sinh.`,
        taskId,
        durationSeconds,
        isLate,
      }
    })
  }
}
