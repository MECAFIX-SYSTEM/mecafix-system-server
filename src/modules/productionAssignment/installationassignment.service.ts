/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion */
/**
- installationassignment.service.ts - PHÂN CÔNG TỰ ĐỘNG THI CÔNG
 *
-  1. scanScheduleReminders(): quét mỗi 30 phút
-       - nhắc / vàng / đỏ khi chưa có lịch thi công chính thức
-       - đến NGÀY thi công mà dự án vẫn chưa READY_TO_SHIP thì báo chủ xưởng + QC
-  2. updateInstallSchedule(): chủ xưởng nhập giờ thi công
-       - [CHẶN CỨNG] trùng ca / hết thợ rảnh: ném 409, KHÔNG lưu, KHÔNG gỡ / giao lại nhân sự
-       - hạn lắp khung muộn hơn giờ thi công mới: gỡ việc chưa bắt đầu để xếp lại
-       - nhập ngày HÔM NAY: kiểm tra sản xuất đã phân công chưa, chưa thì giao bù cho thợ rảnh
-       - nhập ngày TƯƠNG LAI: tự giao thợ thi công + QC ngay, chủ xưởng sửa tay được, thợ / QC xem ở my-appointments
-  3. run(): tự giao thợ thi công (theo bộ cửa) + QC hiện trường
-  4. endShift(): thợ chốt ca cuối ngày
-  5. myAppointments(): chủ xưởng / QC / thợ xem lịch hẹn thi công (kể cả chưa tới ngày)
-  6. previewSlot(): xem trước ca thi công (thợ rảnh, QC rảnh, dự án trùng, giờ gợi ý)
 */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common'
import { Prisma, ProjectStatus, QcItemStatus, TaskStatus, TaskType, UserRole } from '@prisma/client'
import { PrismaService } from '../../database/prisma.service'
import {
  checkSlotFitsWorkDay,
  checkWorkingHours,
  getScaleRule,
  planInstallSlot,
  requiredWorkshopQc,
} from '../system-config/auto-assignment.calculator'
import {
  AUTO_ASSIGNMENT_CONFIG_KEYS,
  AutoAssignmentConfigValues,
} from '../system-config/auto-assignment-config.defaults'
import { AutoAssignmentConfigService } from '../system-config/autoassignmentconfig.service'
import { assertScheduleChain, fmtVn, rangesOverlap, taskStart } from '../door-assignments/door-assignment-schedule.util'
import {
  ACTIVE_TASK_STATUSES,
  DOOR_TASK_TYPES,
  NO_APPOINTMENT_TASK_TYPES,
  startOfVnDay,
} from '../door-assignments/door-task.constants'
import { DoorAssignmentsService } from '../door-assignments/door-assignments.service'
import { AssignDoorsDto } from '../door-assignments/dto/assign-doors.dto'
import { NotificationsService } from '../notifications/notifications.service'
import { NotificationType } from '../notifications/schemas/notification.schema'
import {
  InstallQcCandidate,
  InstallWorker,
  ScheduleReminderLevel,
  computeScheduleReminderLevel,
  pickInstallQc,
  planInstallAssignments,
} from './installation-assignment.planner'
import { ProductionAssignmentService } from './productionassignment.service'
import { computeSiteProgress, readNearPercent } from './site-progress.util'

const MINUTE_MS = 60_000
const DAY_MS = 86_400_000
const MAX_DURATION_MINUTES = 43_200
/** Các key luôn lấy từ DB hiện hành, snapshot lúc chốt không được đè */
const LIVE_ONLY_KEYS: string[] = ['workDayStart', 'workDayEnd', 'shiftEndWarningMinutes']

/** Chỉ đổi được lịch khi xưởng đang làm hoặc đã xong, chưa ra công trình (dùng cho scanTentativeReminders, GIỮ NGUYÊN) */
const SCHEDULE_EDITABLE: ProjectStatus[] = [ProjectStatus.MANUFACTURING, ProjectStatus.READY_TO_SHIP]
/** Riêng updateInstallSchedule: cho dời lịch cả khi đã INSTALLING (thi công dở dang chờ dời lịch) */
const INSTALL_SCHEDULE_EDITABLE: ProjectStatus[] = [
  ProjectStatus.MANUFACTURING,
  ProjectStatus.READY_TO_SHIP,
  ProjectStatus.INSTALLING,
]
/** Cho phép chạy phân công (kể cả chạy lại khi đã bắt đầu thi công để giao nốt bộ còn thiếu) */
const ASSIGN_RUNNABLE: ProjectStatus[] = [
  ProjectStatus.MANUFACTURING,
  ProjectStatus.READY_TO_SHIP,
  ProjectStatus.INSTALLING,
]
/** Việc gặp khách: nặng gấp đôi và loại thợ nếu trùng khung thi công */
const CUSTOMER_FACING: ReadonlySet<TaskType> = new Set<TaskType>([TaskType.SURVEY, TaskType.ON_SITE_INSTALLATION])
const QC_ACTIVE_PROJECT_STATUSES: ProjectStatus[] = [
  ProjectStatus.MANUFACTURING,
  ProjectStatus.READY_TO_SHIP,
  ProjectStatus.INSTALLING,
  ProjectStatus.QC_PASSED,
]
// Các trạng thái dự án mà QC được tính là "đang bận công trình" */
const QC_BUSY_STATUSES: ProjectStatus[] = [
  ProjectStatus.MANUFACTURING,
  ProjectStatus.READY_TO_SHIP,
  ProjectStatus.INSTALLING,
]
/** Lịch hẹn thi công còn hiệu lực */
const APPOINTMENT_STATUSES: ProjectStatus[] = [
  ProjectStatus.MANUFACTURING,
  ProjectStatus.READY_TO_SHIP,
  ProjectStatus.INSTALLING,
]

const isSameVnDay = (a: Date, b: Date) => startOfVnDay(a).getTime() === startOfVnDay(b).getTime()
const isSerializationFailure = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034'

export interface InstallStepResult {
  step: 'INSTALLER' | 'QC'
  status: 'ASSIGNED' | 'PLANNED' | 'SKIPPED' | 'UNASSIGNED'
  message: string
  detail?: Record<string, unknown>
}

export interface UpdateInstallScheduleInput {
  installScheduledAt: string
  expectedDeliveryAt?: string
  skipAutoAssign?: boolean
  /** Thợ chọn tay theo bộ cửa (sau khi tự giao xong sẽ đổi sang người này) */
  doors?: { doorId: string; installerId: string }[]
  qcId?: string | null
}

/** Việc lắp khung CHƯA BẮT ĐẦU của dự án khác: nhường chỗ cho lịch hẹn thi công khách */
interface YieldTask {
  id: string
  projectId: string
  projectCode: string
  doorCode: string | null
  workerId: string
  start: Date
  end: Date
}

/** 1 bộ cửa trong bản xem trước phân công thi công */
export interface SuggestedDoor {
  doorId: string
  doorCode: string
  /** Người dự kiến (hoặc người đang giữ bộ này). null = chưa xếp được */
  installer: { id: string; fullName: string } | null
  /** CURRENT = đã có task, SUGGESTED = hệ thống sẽ giao, UNASSIGNED = chưa có người */
  source: 'CURRENT' | 'SUGGESTED' | 'UNASSIGNED'
  /** true = chủ xưởng được đổi người (bộ chưa bắt đầu / đang REWORK / chưa giao) */
  canEdit: boolean
  plannedStartAt: Date | null
  dueAt: Date | null
  /** Thợ có thể thay cho bộ này, đã xếp ít việc nhất trước. null = dùng availableInstallers */
  candidates: { id: string; fullName: string; activeTasks: number }[] | null
  reason: string | null
}

export interface InstallSuggestion {
  doors: SuggestedDoor[]
  qc: { id: string; fullName: string; source: 'CURRENT' | 'SUGGESTED'; reason: string } | null
  mode: 'SINGLE' | 'SPLIT' | null
  warnings: string[]
}

@Injectable()
export class InstallationAssignmentService {
  private readonly logger = new Logger(InstallationAssignmentService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: AutoAssignmentConfigService,
    private readonly doorAssignments: DoorAssignmentsService,
    private readonly production: ProductionAssignmentService,
    @Optional()
    @Inject(forwardRef(() => NotificationsService))
    private readonly notificationsService?: NotificationsService,
  ) {}

  /**
   * Gộp cấu hình hiện hành với snapshot lưu trên dự án (snapshot thắng).
   * Chỉ lấy key đúng kiểu để snapshot hỏng / thiếu không làm vỡ cấu hình.
   */
  private resolveConfig(live: AutoAssignmentConfigValues, snapshot: unknown): AutoAssignmentConfigValues {
    if (typeof snapshot !== 'object' || snapshot === null || Array.isArray(snapshot)) return live
    const merged = { ...live } as unknown as Record<string, unknown>
    const snap = snapshot as Record<string, unknown>
    for (const key of AUTO_ASSIGNMENT_CONFIG_KEYS) {
      if (LIVE_ONLY_KEYS.includes(key)) continue
      const value = snap[key]
      if (value !== undefined && typeof value === typeof live[key]) merged[key] = value
    }
    return merged as unknown as AutoAssignmentConfigValues
  }

  /** project.assignedInstallers luôn suy ra từ task theo bộ cửa */
  private async syncInstallers(tx: Prisma.TransactionClient, projectId: string) {
    const rows = await tx.task.findMany({
      where: { projectId, doorId: { not: null }, taskType: { in: DOOR_TASK_TYPES } },
      select: { assignedToId: true },
      distinct: ['assignedToId'],
    })
    await tx.project.update({
      where: { id: projectId },
      data: { assignedInstallers: { set: rows.map((r) => ({ id: r.assignedToId })) } },
    })
  }

  // ===========================================================================
  // 1. QUÉT NHẮC (gọi mỗi 30 phút)
  // ===========================================================================
  async scanScheduleReminders(now = new Date()) {
    const tentative = await this.scanTentativeReminders(now)
    const installDay = await this.scanInstallDayNotReady(now)
    return { ...tentative, installDayNotReady: installDay }
  }

  /** Nhắc "chưa có lịch thi công chính thức" */
  private async scanTentativeReminders(now: Date) {
    const projects = await this.prisma.project.findMany({
      where: {
        status: { in: SCHEDULE_EDITABLE },
        hasFixedInstallTime: false,
        manufacturingDeadline: { not: null },
      },
      select: {
        id: true,
        code: true,
        status: true,
        manufacturingDeadline: true,
        productionConfirmedAt: true,
        createdAt: true,
        autoAssignmentConfigSnapshot: true,
        installScheduleWarnedLevel: true,
      },
    })
    if (projects.length === 0) return { checked: 0, notified: 0 }

    const cfg = await this.configService.get()
    let notified = 0

    for (const p of projects) {
      if (!p.manufacturingDeadline) continue
      const level = computeScheduleReminderLevel({
        status: p.status,
        now,
        installAt: p.manufacturingDeadline,
        windowStart: p.productionConfirmedAt ?? p.createdAt,
        nearPercent: readNearPercent(p.autoAssignmentConfigSnapshot, cfg.nearDeadlinePercent),
      })
      // [A4] Tạm tắt nhắc mức 1-2 (giữ code), chỉ còn mức 3 (đỏ)
      if (level < 3) continue
      if (level <= p.installScheduleWarnedLevel) continue

      // Chiếm lượt nhắc (chống gửi trùng khi chạy nhiều instance / quét chồng)
      const claimed = await this.prisma.project.updateMany({
        where: { id: p.id, hasFixedInstallTime: false, installScheduleWarnedLevel: { lt: level } },
        data: { installScheduleWarnedLevel: level },
      })
      if (claimed.count !== 1) continue

      try {
        await this.sendReminder(p.id, p.code, level, p.manufacturingDeadline)
        notified += 1
      } catch (error) {
        await this.prisma.project.updateMany({
          where: { id: p.id, installScheduleWarnedLevel: level },
          data: { installScheduleWarnedLevel: p.installScheduleWarnedLevel },
        })
        this.logger.error(`Không gửi được nhắc lịch thi công ${p.code}`, error instanceof Error ? error.stack : '')
      }
    }
    return { checked: projects.length, notified }
  }

  /**
   * Đã tới NGÀY thi công (lịch chính thức) mà dự án vẫn MANUFACTURING (QC chưa chuyển READY_TO_SHIP):
   * thợ đã có task nhưng chưa bắt đầu được, báo chủ xưởng + QC một lần.
   * Với dự án lịch chính thức, installScheduleWarnedLevel dùng làm cờ đã báo (3 = đã báo), reset về 0 khi lưu lịch.
   */
  private async scanInstallDayNotReady(now: Date) {
    const projects = await this.prisma.project.findMany({
      where: {
        status: ProjectStatus.MANUFACTURING,
        hasFixedInstallTime: true,
        installScheduledAt: { not: null, lt: new Date(now.getTime() + DAY_MS) },
        installScheduleWarnedLevel: { lt: 3 },
      },
      select: { id: true, code: true, installScheduledAt: true, installScheduleWarnedLevel: true },
    })
    let notified = 0
    for (const p of projects) {
      if (!p.installScheduledAt || now.getTime() < startOfVnDay(p.installScheduledAt).getTime()) continue

      const claimed = await this.prisma.project.updateMany({
        where: { id: p.id, status: ProjectStatus.MANUFACTURING, installScheduleWarnedLevel: { lt: 3 } },
        data: { installScheduleWarnedLevel: 3 },
      })
      if (claimed.count !== 1) continue

      try {
        await this.notificationsService?.sendToRoles([UserRole.SHOP_OWNER, UserRole.QC_INSPECTOR], {
          title: 'Đã tới ngày thi công nhưng xưởng chưa xuất',
          content:
            `Dự án ${p.code} có lịch thi công ${fmtVn(p.installScheduledAt)} nhưng chưa READY_TO_SHIP ` +
            '(QC chưa chốt khung / kính). Thợ chưa bắt đầu được, hãy xử lý để kịp lịch hẹn khách.',
          type: NotificationType.TASK_OVERDUE,
          referenceType: 'Project',
          referenceId: p.id,
          metadata: {
            kind: 'INSTALL_DAY_NOT_READY',
            projectId: p.id,
            projectCode: p.code,
            installScheduledAt: p.installScheduledAt.toISOString(),
          },
        })
        notified += 1
      } catch (error) {
        await this.prisma.project.updateMany({
          where: { id: p.id, installScheduleWarnedLevel: 3 },
          data: { installScheduleWarnedLevel: p.installScheduleWarnedLevel },
        })
        this.logger.error(
          `Không gửi được cảnh báo tới ngày thi công ${p.code}`,
          error instanceof Error ? error.stack : '',
        )
      }
    }
    return { checked: projects.length, notified }
  }

  private async sendReminder(projectId: string, code: string, level: ScheduleReminderLevel, installAt: Date) {
    const mark = fmtVn(installAt)
    const content: Record<1 | 2 | 3, { title: string; text: string; kind: string }> = {
      1: {
        title: 'Xưởng đã xong, chưa có lịch thi công',
        text: `Dự án ${code} đã xong khung và kính (chờ xuất xưởng) nhưng chưa có ngày giờ thi công chính thức. Hãy chốt lịch lắp với khách.`,
        kind: 'INSTALL_SCHEDULE_REMINDER',
      },
      2: {
        title: 'Sắp tới thời điểm thi công, chưa có lịch',
        text: `Dự án ${code} sắp tới mốc thi công dự kiến (${mark}) nhưng chưa có lịch chính thức. Hãy cập nhật ngày giờ thi công để kịp điều thợ.`,
        kind: 'INSTALL_SCHEDULE_YELLOW',
      },
      3: {
        title: 'KHẨN: Đã tới mốc thi công, chưa có lịch',
        text: `Dự án ${code} đã tới hoặc quá mốc thi công dự kiến (${mark}) mà chưa có lịch chính thức. Cập nhật ngay để tránh trễ hẹn bàn giao.`,
        kind: 'INSTALL_SCHEDULE_RED',
      },
    }
    if (level === 0) return
    const c = content[level]
    await this.notificationsService?.sendToRoles([UserRole.SHOP_OWNER], {
      title: c.title,
      content: c.text,
      type: NotificationType.TASK_OVERDUE,
      referenceType: 'Project',
      referenceId: projectId,
      metadata: { kind: c.kind, level, projectId, projectCode: code, installScheduledAt: installAt.toISOString() },
    })
  }

  /**
   * Tính ca thi công (KHÔNG ghi DB): dự án khác trùng ca, thợ rảnh, QC rảnh, giờ gợi ý.
   * Dùng chung cho previewSlot và chặn cứng trong updateInstallSchedule.
   */
  private async computeInstallSlot(
    db: Prisma.TransactionClient | PrismaService,
    installAt: Date,
    excludeProjectId: string | undefined,
    cfg: AutoAssignmentConfigValues,
  ) {
    const lockMs = cfg.installSlotLockMinutes * MINUTE_MS
    const slotEndsAt = new Date(installAt.getTime() + lockMs)
    const notSelf = excludeProjectId ? { id: { not: excludeProjectId } } : {}

    // 1. Dự án khác đã có lịch thi công chính thức gần giờ này
    const others = await db.project.findMany({
      where: {
        ...notSelf,
        status: { in: APPOINTMENT_STATUSES },
        OR: [
          { hasFixedInstallTime: true },
          { tasks: { some: { taskType: TaskType.ON_SITE_INSTALLATION, status: { in: ACTIVE_TASK_STATUSES } } } },
        ],
        installScheduledAt: {
          gt: new Date(installAt.getTime() - lockMs),
          lt: new Date(installAt.getTime() + 7 * DAY_MS),
        },
      },
      select: { code: true, installScheduledAt: true },
    })
    const slotPlan = planInstallSlot(
      installAt,
      others.flatMap((p) => (p.installScheduledAt ? [{ code: p.code, at: p.installScheduledAt }] : [])),
      cfg,
    )

    // 2. Thợ thi công: loại người có việc gặp khách (đo / thi công) của dự án khác chồng ca
    const installers = await db.user.findMany({
      where: { role: UserRole.ON_SITE_INSTALLER, isActive: true },
      select: { id: true, fullName: true },
      orderBy: { fullName: 'asc' },
    })
    const busyTasks = installers.length
      ? await db.task.findMany({
          where: {
            assignedToId: { in: installers.map((u) => u.id) },
            taskType: { in: Array.from(CUSTOMER_FACING) },
            status: { in: ACTIVE_TASK_STATUSES },
            dueAt: { not: null },
            ...(excludeProjectId && { projectId: { not: excludeProjectId } }),
          },
          // SAU
          select: {
            assignedToId: true,
            plannedStartAt: true,
            assignedAt: true,
            dueAt: true,
            taskType: true,
            project: { select: { code: true } },
          },
        })
      : []
    const busyInstallerIds = new Set(
      busyTasks
        .filter((t) => t.dueAt && rangesOverlap(installAt, slotEndsAt, taskStart(t), t.dueAt))
        .map((t) => t.assignedToId),
    )
    // Lịch gặp khách (đo / thi công) của từng thợ trong NGÀY (giờ VN) của ca thi công
    const dayStart = startOfVnDay(installAt)
    const dayEnd = new Date(dayStart.getTime() + DAY_MS)
    // Số việc đang mở của từng thợ (giống availableSurveyors.activeTasks bên preview đo)
    const loadRows = installers.length
      ? await db.task.findMany({
          where: { assignedToId: { in: installers.map((u) => u.id) }, status: { in: ACTIVE_TASK_STATUSES } },
          select: { assignedToId: true },
        })
      : []
    const loadOf = (id: string) => loadRows.filter((t) => t.assignedToId === id).length
    const availableInstallers = installers
      .filter((u) => !busyInstallerIds.has(u.id))
      .map((u) => {
        const appointmentsThatDay = busyTasks.flatMap((t) =>
          t.assignedToId === u.id && t.dueAt && rangesOverlap(dayStart, dayEnd, taskStart(t), t.dueAt)
            ? [{ projectCode: t.project.code, taskType: t.taskType, start: taskStart(t), end: t.dueAt }]
            : [],
        )
        return {
          ...u,
          activeTasks: loadOf(u.id),
          appointmentsThatDay,
          isFreeAllDay: appointmentsThatDay.length === 0,
        }
      })
      // Rảnh cả ngày trước, rồi ít việc nhất, rồi theo tên
      .sort(
        (a, b) =>
          Number(b.isFreeAllDay) - Number(a.isFreeAllDay) ||
          a.activeTasks - b.activeTasks ||
          a.fullName.localeCompare(b.fullName, 'vi'),
      )

    // 3. QC hiện trường: loại người đang là QC của dự án khác chồng ca
    const qcs = await db.user.findMany({
      where: { role: UserRole.QC_INSPECTOR, isActive: true },
      select: { id: true, fullName: true },
      orderBy: { fullName: 'asc' },
    })
    const qcProjects = qcs.length
      ? await db.project.findMany({
          where: {
            ...notSelf,
            status: { in: QC_BUSY_STATUSES },
            installQcId: { in: qcs.map((q) => q.id) },
            installScheduledAt: { not: null },
            expectedDeliveryAt: { not: null },
          },
          select: { installQcId: true, installScheduledAt: true, expectedDeliveryAt: true },
        })
      : []
    const busyQcIds = new Set(
      qcProjects
        .filter((p) => rangesOverlap(installAt, slotEndsAt, p.installScheduledAt as Date, p.expectedDeliveryAt as Date))
        .map((p) => p.installQcId),
    )

    return {
      lockMinutes: cfg.installSlotLockMinutes,
      slotEndsAt,
      hasConflict: slotPlan.conflicts.length > 0 || (installers.length > 0 && availableInstallers.length === 0),
      conflictingProjects: slotPlan.conflicts.map((c) => ({ projectCode: c.code, installScheduledAt: c.at })),
      totalInstallers: installers.length,
      freeInstallers: availableInstallers.length,
      availableInstallers, // [{ id, fullName, appointmentsThatDay, isFreeAllDay }]: FE cho chủ xưởng chọn người
      freeAllDayInstallers: availableInstallers.filter((i) => i.isFreeAllDay).length,
      canEditInstallers: availableInstallers.length > 0,
      /** true = có từ 2 thợ rảnh trở lên, chủ xưởng có thể chia bộ cửa cho nhiều thợ */
      canSplitAcrossInstallers: availableInstallers.length >= 2,
      availableQcs: qcs.filter((q) => !busyQcIds.has(q.id)),
      canEditQc: qcs.some((q) => !busyQcIds.has(q.id)),
      suggestedAt: slotPlan.suggestedAt,
    }
  }

  /**
   * [CHỦ XƯỞNG] Xem trước ca thi công, không ghi DB.
   * Có projectId thì trả luôn người DỰ KIẾN (suggestedDoors, suggestedQc) theo đúng thuật toán của run(),
   * để chủ xưởng sửa trước khi lưu lịch.
   */
  async previewSlot(q: { installAt: string; projectId?: string; expectedDeliveryAt?: string }) {
    const installAt = new Date(q.installAt)
    const cfg = await this.configService.get()
    const slot = await this.computeInstallSlot(this.prisma, installAt, q.projectId, cfg)
    const working = checkWorkingHours(installAt, cfg)
    // Ngoài giờ thì dùng cảnh báo ngoài giờ; trong giờ thì kiểm ca có đủ phút tới hết ca không
    const slotFit = checkSlotFitsWorkDay(installAt, cfg.installSlotLockMinutes, cfg, 'Ca thi công')

    const suggestion = q.projectId
      ? await this.suggestAssignments(
          q.projectId,
          installAt,
          q.expectedDeliveryAt ? new Date(q.expectedDeliveryAt) : null,
          cfg,
        )
      : null
    const suggestionWarnings = [...(suggestion?.warnings ?? [])]

    // Gắn thêm "rảnh cả ngày / lịch hẹn trong ngày" cho mọi thợ xuất hiện trong gợi ý
    const freeInfo = new Map(slot.availableInstallers.map((i) => [i.id, i]))
    const decorate = <T extends { id: string }>(p: T) => {
      const f = freeInfo.get(p.id)
      return { ...p, isFreeAllDay: f?.isFreeAllDay ?? false, appointmentsThatDay: f?.appointmentsThatDay ?? [] }
    }

    const suggestedDoors = (suggestion?.doors ?? []).map((d) => ({
      ...d,
      installer: d.installer ? decorate(d.installer) : null,
      candidates: d.candidates ? d.candidates.map(decorate) : null,
    }))

    // Danh sách thợ tự phân công ở CẤP NGOÀI (giống `surveyor` bên preview đo)
    const byInstaller = new Map<string, { id: string; fullName: string; doorCodes: string[] }>()
    for (const d of suggestedDoors) {
      if (!d.installer) continue
      const cur = byInstaller.get(d.installer.id) ?? {
        id: d.installer.id,
        fullName: d.installer.fullName,
        doorCodes: [] as string[],
      }
      cur.doorCodes.push(d.doorCode)
      byInstaller.set(d.installer.id, cur)
    }
    const suggestedInstallers = [...byInstaller.values()].map((i) => ({ ...decorate(i), doors: i.doorCodes.length }))

    // Không có gợi ý theo bộ cửa (không truyền projectId, hoặc thiếu giờ bàn giao, hoặc thợ trùng cả khung dài):
    // vẫn đưa thợ rảnh nhất của ca để chủ xưởng có người chọn sẵn
    let suggestionSource: 'PROJECT' | 'SLOT_ONLY' = 'PROJECT'
    if (suggestedInstallers.length === 0 && slot.availableInstallers.length > 0) {
      const best = slot.availableInstallers[0]
      suggestedInstallers.push({
        id: best.id,
        fullName: best.fullName,
        doorCodes: [],
        doors: 0,
        isFreeAllDay: best.isFreeAllDay,
        appointmentsThatDay: best.appointmentsThatDay,
      })
      suggestionSource = 'SLOT_ONLY'
      suggestionWarnings.push(
        q.projectId
          ? 'Chưa chia được theo từng bộ cửa, tạm gợi ý thợ rảnh nhất trong ca. Chủ xưởng chọn người cho từng bộ.'
          : 'Chưa truyền projectId nên chưa chia theo bộ cửa, tạm gợi ý thợ rảnh nhất trong ca.',
      )
    }

    const fallbackQc = slot.availableQcs[0]
    const suggestedQc =
      suggestion?.qc ??
      (fallbackQc
        ? {
            id: fallbackQc.id,
            fullName: fallbackQc.fullName,
            source: 'SUGGESTED' as const,
            reason: 'QC rảnh trong ca (chưa tính tải theo dự án)',
          }
        : null)

    return {
      installAt,
      isToday: isSameVnDay(installAt, new Date()),
      ...working,
      ...slot,
      slotFit,
      warnings: [working.warning ?? slotFit.warning].filter((w): w is string => !!w),
      // ---- Người dự kiến để FE hiển thị sẵn và cho chủ xưởng sửa ----
      suggestionSource,
      suggestedInstallers, // [{ id, fullName, doors, doorCodes, isFreeAllDay, appointmentsThatDay }]
      suggestedQc,
      suggestedDoors,
      suggestedMode: suggestion?.mode ?? (suggestedInstallers.length > 1 ? 'SPLIT' : 'SINGLE'),
      suggestionWarnings,
    }
  }

  /**
   * Tính người dự kiến cho từng bộ cửa + QC hiện trường (KHÔNG ghi DB).
   * Dùng đúng planInstallAssignments / pickInstallQc như run() nên kết quả khớp lúc lưu lịch thật.
   */
  private async suggestAssignments(
    projectId: string,
    installAt: Date,
    handoverInput: Date | null,
    live: AutoAssignmentConfigValues,
  ): Promise<InstallSuggestion> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        status: true,
        expectedDeliveryAt: true,
        surveyQcId: true,
        productionQcId: true,
        installQcId: true,
        autoAssignmentConfigSnapshot: true,
        doors: { select: { id: true, code: true, siteQcStatus: true }, orderBy: { code: 'asc' } },
      },
    })
    if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')

    const warnings: string[] = []
    const end = handoverInput ?? project.expectedDeliveryAt
    if (!end) {
      return {
        doors: [],
        qc: null,
        mode: null,
        warnings: ['Dự án chưa có ngày giờ hẹn bàn giao nên chưa gợi ý được người.'],
      }
    }
    const start = new Date(Math.max(Date.now(), installAt.getTime()))
    if (end.getTime() - start.getTime() < 2 * MINUTE_MS) {
      return {
        doors: [],
        qc: null,
        mode: null,
        warnings: [`Khung giờ thi công (${fmtVn(start)} - ${fmtVn(end)}) quá ngắn, hãy giao tay.`],
      }
    }
    const cfg = this.resolveConfig(live, project.autoAssignmentConfigSnapshot)

    // Task thi công hiện có của từng bộ cửa
    const tasks = await this.prisma.task.findMany({
      where: { projectId, taskType: TaskType.ON_SITE_INSTALLATION, doorId: { not: null } },
      orderBy: { assignedAt: 'desc' },
      select: {
        doorId: true,
        status: true,
        startedAt: true,
        plannedStartAt: true,
        dueAt: true,
        assignedTo: { select: { id: true, fullName: true } },
      },
    })
    const latest = new Map<string, (typeof tasks)[number]>()
    for (const t of tasks) if (t.doorId && !latest.has(t.doorId)) latest.set(t.doorId, t)

    // Bộ chưa nghiệm thu và chưa có task: lập kế hoạch như run()
    const toAssign = project.doors.filter((d) => d.siteQcStatus !== QcItemStatus.PASSED && !latest.has(d.id))
    let workers: InstallWorker[] = []
    let plan: ReturnType<typeof planInstallAssignments> | null = null
    if (toAssign.length > 0) {
      workers = (await this.loadInstallers(projectId)).workers
      plan = planInstallAssignments(workers, toAssign, start, end, getScaleRule(project.doors.length, cfg).scale)
      for (const reason of new Set(plan.unassigned.map((u) => u.reason))) warnings.push(reason)
    }
    const assignments = plan?.assignments ?? []
    const plannedByDoor = new Map(assignments.map((a) => [a.doorId, a]))
    const unassignedByDoor = new Map((plan?.unassigned ?? []).map((u) => [u.doorId, u.reason]))

    // Thợ có thể thay cho 1 bộ: rảnh đúng khung giờ của bộ đó, không trùng bộ khác trong kế hoạch, ít việc nhất trước
    const candidatesFor = (a: { doorId: string; start: Date; end: Date }) =>
      workers
        .filter(
          (w) =>
            !w.busy.some((b) => rangesOverlap(a.start, a.end, b.start, b.end)) &&
            !w.customerBusy.some((b) => rangesOverlap(a.start, a.end, b.start, b.end)) &&
            !assignments.some(
              (o) => o.workerId === w.id && o.doorId !== a.doorId && rangesOverlap(a.start, a.end, o.start, o.end),
            ),
        )
        .sort((x, y) => x.load - y.load || x.fullName.localeCompare(y.fullName))
        .map((w) => ({ id: w.id, fullName: w.fullName, activeTasks: w.load }))

    const doors: SuggestedDoor[] = project.doors.map((d): SuggestedDoor => {
      const t = latest.get(d.id)
      if (t) {
        const editable =
          d.siteQcStatus !== QcItemStatus.PASSED &&
          ((t.status === TaskStatus.TODO && t.startedAt === null) || t.status === TaskStatus.REWORK)
        return {
          doorId: d.id,
          doorCode: d.code,
          installer: t.assignedTo,
          source: 'CURRENT',
          canEdit: editable,
          plannedStartAt: t.plannedStartAt,
          dueAt: t.dueAt,
          candidates: null,
          reason: null,
        }
      }
      const a = plannedByDoor.get(d.id)
      if (a) {
        return {
          doorId: d.id,
          doorCode: d.code,
          installer: { id: a.workerId, fullName: a.workerName },
          source: 'SUGGESTED',
          canEdit: true,
          plannedStartAt: a.start,
          dueAt: a.end,
          candidates: candidatesFor(a),
          reason: null,
        }
      }
      return {
        doorId: d.id,
        doorCode: d.code,
        installer: null,
        source: 'UNASSIGNED',
        canEdit: d.siteQcStatus !== QcItemStatus.PASSED,
        plannedStartAt: null,
        dueAt: null,
        candidates: null,
        reason: unassignedByDoor.get(d.id) ?? null,
      }
    })

    // QC hiện trường dự kiến
    const choice = await this.chooseQc(project, cfg, start, end)
    const qc = choice.qc
      ? { ...choice.qc, source: choice.keep ? ('CURRENT' as const) : ('SUGGESTED' as const), reason: choice.reason }
      : null
    if (!choice.qc) warnings.push(`QC: ${choice.reason}`)

    return { doors, qc, mode: plan && assignments.length > 0 ? plan.mode : null, warnings }
  }
  /**
   * [CHỦ XƯỞNG] Đổi thợ thi công (theo bộ cửa) và/hoặc QC hiện trường sau khi đã có lịch thi công.
   * Kiểm tra người mới còn rảnh ca TRƯỚC khi ghi; không rảnh thì 409 và không đổi gì.
   */
  async changeAssignees(
    projectId: string,
    dto: { qcId?: string | null; doors?: { doorId: string; installerId: string }[] },
    ownerId: string,
  ) {
    const doors = dto.doors ?? []
    if (dto.qcId === undefined && doors.length === 0) {
      throw new BadRequestException('Phải truyền qcId hoặc doors (đổi thợ theo bộ cửa).')
    }
    if (new Set(doors.map((d) => d.doorId)).size !== doors.length) {
      throw new BadRequestException('Mỗi bộ cửa chỉ được đổi cho 1 thợ trong cùng một lần gửi.')
    }

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        code: true,
        status: true,
        hasFixedInstallTime: true,
        installScheduledAt: true,
        installQcId: true,
      },
    })
    if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    if (!ASSIGN_RUNNABLE.includes(project.status)) {
      throw new BadRequestException(`Không đổi người khi dự án ở ${project.status}.`)
    }
    if (!project.hasFixedInstallTime || !project.installScheduledAt) {
      throw new BadRequestException('Dự án chưa có lịch thi công chính thức, hãy lưu lịch thi công trước.')
    }

    const cfg = await this.configService.get()
    const slot = await this.computeInstallSlot(this.prisma, project.installScheduledAt, projectId, cfg)

    // ---- Kiểm tra hết trước khi ghi ----
    if (dto.qcId && dto.qcId !== project.installQcId && !slot.availableQcs.some((q) => q.id === dto.qcId)) {
      throw new ConflictException(
        'QC đang có lịch công trình khác trùng ca thi công hoặc không hoạt động. Chọn trong availableQcs của GET /install-assignment/preview-slot.',
      )
    }
    const freeInstallerIds = new Set(slot.availableInstallers.map((i) => i.id))
    const notFree = doors.filter((d) => !freeInstallerIds.has(d.installerId))
    if (notFree.length > 0) {
      throw new ConflictException(
        `Có thợ không rảnh ca thi công ${fmtVn(project.installScheduledAt)} (đang có lịch gặp khách khác trùng ca) hoặc không hoạt động: ` +
          `${[...new Set(notFree.map((d) => d.installerId))].join(', ')}. Chọn trong availableInstallers.`,
      )
    }

    // ---- Đổi thợ: giữ nguyên khung giờ cũ của từng bộ cửa ----
    let installers: unknown = null
    if (doors.length > 0) {
      const tasks = await this.prisma.task.findMany({
        where: {
          projectId,
          taskType: TaskType.ON_SITE_INSTALLATION,
          doorId: { in: doors.map((d) => d.doorId) },
        },
        orderBy: { assignedAt: 'desc' },
        select: { doorId: true, plannedStartAt: true, dueAt: true },
      })
      const latestByDoor = new Map<string, (typeof tasks)[number]>()
      for (const t of tasks) if (t.doorId && !latestByDoor.has(t.doorId)) latestByDoor.set(t.doorId, t)

      const assignments = doors.map((d) => {
        const t = latestByDoor.get(d.doorId)
        if (!t?.plannedStartAt || !t.dueAt) {
          throw new BadRequestException(
            'Có bộ cửa chưa được giao thợ thi công. Dùng POST /door-assignments/projects/{id}/site để giao mới.',
          )
        }
        const minutes = Math.round((t.dueAt.getTime() - t.plannedStartAt.getTime()) / MINUTE_MS)
        return {
          doorId: d.doorId,
          installerId: d.installerId,
          durationMinutes: Math.min(MAX_DURATION_MINUTES, Math.max(1, minutes)),
          plannedStartAt: t.plannedStartAt.toISOString(),
        }
      })
      installers = await this.doorAssignments.assign(projectId, 'SITE', { assignments } as AssignDoorsDto, ownerId)
    }

    // ---- Đổi QC ----
    let installQcId = project.installQcId
    if (dto.qcId !== undefined && dto.qcId !== project.installQcId) {
      await this.prisma.project.update({ where: { id: projectId }, data: { installQcId: dto.qcId } })
      await this.prisma.auditLog.create({
        data: {
          userId: ownerId,
          action: 'CHANGE_INSTALL_QC',
          targetEntity: 'Project',
          targetId: projectId,
          metaData: { projectCode: project.code, previousQcId: project.installQcId, qcId: dto.qcId },
        },
      })
      installQcId = dto.qcId
      if (dto.qcId) {
        void this.notificationsService
          ?.notifyProjectAssigned({
            userId: dto.qcId,
            role: UserRole.QC_INSPECTOR,
            projectCode: project.code,
            projectId,
          })
          .catch(() => undefined)
      }
    }

    return { message: 'Đã đổi người phụ trách thi công.', installers, installQcId }
  }

  // ===========================================================================
  // 2. CHỦ XƯỞNG NHẬP GIỜ THI CÔNG
  // ===========================================================================
  async updateInstallSchedule(projectId: string, dto: UpdateInstallScheduleInput, ownerId: string) {
    const installAt = new Date(dto.installScheduledAt)
    const now = new Date()
    const cfg = await this.configService.get()
    const isToday = isSameVnDay(installAt, now)

    const result = await this.prisma
      .$transaction(
        async (tx) => {
          const project = await tx.project.findUnique({
            where: { id: projectId },
            select: {
              id: true,
              code: true,
              status: true,
              createdAt: true,
              surveyScheduledAt: true,
              expectedDeliveryAt: true,
              installScheduledAt: true,
              manufacturingDeadline: true,
            },
          })
          if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')

          // ---- Chặn cứng ----
          if (!INSTALL_SCHEDULE_EDITABLE.includes(project.status)) {
            throw new BadRequestException(
              `Không sửa được lịch thi công khi công trình ở trạng thái ${project.status} ` +
                '(đã nghiệm thu, đã bàn giao hoặc đã hủy). Chỉ sửa được khi MANUFACTURING / READY_TO_SHIP / INSTALLING.',
            )
          }
          const handoverAt = dto.expectedDeliveryAt ? new Date(dto.expectedDeliveryAt) : project.expectedDeliveryAt
          if (!handoverAt) throw new BadRequestException('Dự án chưa có ngày giờ hẹn bàn giao.')
          if (installAt.getTime() <= now.getTime()) {
            throw new BadRequestException('Ngày giờ thi công phải lớn hơn thời điểm hiện tại.')
          }
          if (handoverAt.getTime() - installAt.getTime() < 2 * MINUTE_MS) {
            throw new BadRequestException(
              `Ngày giờ thi công (${fmtVn(installAt)}) phải trước ngày giờ hẹn bàn giao (${fmtVn(handoverAt)}) ít nhất 2 phút.`,
            )
          }
          assertScheduleChain({
            createdAt: project.createdAt,
            surveyScheduledAt: project.surveyScheduledAt,
            installScheduledAt: installAt,
            expectedDeliveryAt: handoverAt,
          })

          // ---- CHẶN CỨNG trùng ca thi công / hết thợ rảnh ----
          // Phải nằm TRƯỚC mọi thao tác ghi (gỡ việc lắp khung, lưu lịch, đồng bộ task).
          // Ném lỗi ở đây thì không có gì bị đổi, runSafely / topUpProject phía dưới cũng không chạy.
          const installSlot = await this.computeInstallSlot(tx, installAt, projectId, cfg)
          if (installSlot.hasConflict) {
            const reasons: string[] = []
            if (installSlot.conflictingProjects.length > 0) {
              reasons.push(
                `Trùng ca thi công với ${installSlot.conflictingProjects
                  .map((c) => `${c.projectCode} (${fmtVn(c.installScheduledAt)})`)
                  .join(', ')} (mỗi ca khóa ${cfg.installSlotLockMinutes} phút).`,
              )
            }
            if (installSlot.totalInstallers > 0 && installSlot.freeInstallers === 0) {
              reasons.push(
                `Không còn thợ thi công nào rảnh trong ca ${fmtVn(installAt)} - ${fmtVn(installSlot.slotEndsAt)}.`,
              )
            }
            throw new ConflictException({
              message:
                `Không lưu lịch thi công. ${reasons.join(' ')}` +
                (installSlot.suggestedAt ? ` Gợi ý giờ trống gần nhất: ${fmtVn(installSlot.suggestedAt)}.` : ''),
              installSlot,
            })
          }

          // ---- Cảnh báo mềm (vẫn cho lưu) ----
          const warnings: string[] = []
          const installFit = checkSlotFitsWorkDay(installAt, cfg.installSlotLockMinutes, cfg, 'Ca thi công')
          if (installFit.warning) warnings.push(installFit.warning)
          if (project.manufacturingDeadline && installAt.getTime() < project.manufacturingDeadline.getTime()) {
            warnings.push(
              `Giờ thi công sớm hơn hạn chót hoàn thành tại xưởng (${fmtVn(project.manufacturingDeadline)}). ` +
                'Hệ thống sẽ ép việc lắp khung xong trước giờ thi công.',
            )
          }

          // Việc lắp khung có hạn muộn hơn giờ thi công mới:
          //   - chưa bắt đầu (TODO): gỡ ra, sản xuất sẽ xếp lại trong khung giờ mới (sản xuất không có lịch hẹn khách)
          //   - đã bắt đầu / đang làm lại: chỉ cảnh báo, không đụng vào
          const lateFrames = await tx.task.findMany({
            where: {
              projectId,
              taskType: TaskType.FRAME_ASSEMBLY,
              doorId: { not: null },
              status: { in: ACTIVE_TASK_STATUSES },
              dueAt: { gt: installAt },
            },
            include: { door: { select: { code: true } } },
          })
          const releasable = lateFrames.filter((t) => t.status === TaskStatus.TODO && t.startedAt === null)
          const running = lateFrames.filter((t) => !releasable.includes(t))
          if (releasable.length > 0) {
            await tx.task.deleteMany({
              where: { id: { in: releasable.map((t) => t.id) }, status: TaskStatus.TODO, startedAt: null },
            })
            const codes = releasable
              .slice(0, 5)
              .map((t) => t.door?.code)
              .join(', ')
            warnings.push(
              `Đã gỡ ${releasable.length} việc lắp khung chưa bắt đầu (${codes}${releasable.length > 5 ? '...' : ''}) ` +
                'vì hạn muộn hơn giờ thi công mới. Hệ thống tự xếp lại cho thợ rảnh trong khung giờ mới.',
            )
          }
          if (running.length > 0) {
            const codes = running
              .slice(0, 5)
              .map((t) => t.door?.code)
              .join(', ')
            warnings.push(
              `Có ${running.length} bộ lắp khung đã bắt đầu (${codes}${running.length > 5 ? '...' : ''}) ` +
                'nhưng hạn hoàn thành muộn hơn giờ thi công mới. Hãy đôn đốc thợ.',
            )
          }

          // ---- Lưu lịch (khóa lạc quan theo trạng thái). Reset cờ cảnh báo "tới ngày mà chưa xuất xưởng" ----
          const updated = await tx.project.updateMany({
            where: { id: projectId, status: { in: INSTALL_SCHEDULE_EDITABLE } },
            data: {
              installScheduledAt: installAt,
              expectedDeliveryAt: handoverAt,
              hasFixedInstallTime: true,
              installScheduleWarnedLevel: 0,
            },
          })
          if (updated.count !== 1) {
            throw new BadRequestException('Trạng thái công trình vừa thay đổi, hãy tải lại và thử lại.')
          }

          // ---- Đồng bộ các việc thi công đang chờ làm ----
          const sync = await this.syncPendingSiteTasks(tx, projectId, project.installScheduledAt, installAt, handoverAt)
          await this.syncInstallers(tx, projectId)

          await tx.auditLog.create({
            data: {
              userId: ownerId,
              action: 'UPDATE_INSTALL_SCHEDULE',
              targetEntity: 'Project',
              targetId: projectId,
              metaData: {
                before: {
                  installScheduledAt: project.installScheduledAt?.toISOString() ?? null,
                  expectedDeliveryAt: project.expectedDeliveryAt?.toISOString() ?? null,
                },
                after: { installScheduledAt: installAt.toISOString(), expectedDeliveryAt: handoverAt.toISOString() },
                isToday,
                warnings,
                syncedTasks: sync.synced,
                removedTasks: sync.removed,
                releasedFrameTasks: releasable.length,
              } as unknown as Prisma.InputJsonValue,
            },
          })

          return { warnings, handoverAt, sync, releasedFrames: releasable.length, installSlot }
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      )
      .catch((error: unknown) => {
        if (isSerializationFailure(error)) {
          throw new ConflictException('Lịch vừa thay đổi, hãy tải lại và thử lại.')
        }
        throw error
      })

    // ---- Tự giao thợ thi công + QC (ngày tương lai hay hôm nay đều giao ngay, chủ xưởng sửa tay được) ----
    const installAssignment = dto.skipAutoAssign ? null : await this.runSafely(projectId, ownerId)

    // ---- Chủ xưởng đã chọn sẵn người ở bước preview: đổi sang người đó (có kiểm tra rảnh / rảnh cả ngày) ----
    let manualPick: { success: boolean; error?: string; result?: unknown } | null = null
    if ((dto.doors && dto.doors.length > 0) || dto.qcId !== undefined) {
      try {
        const changed = await this.changeAssignees(projectId, { doors: dto.doors, qcId: dto.qcId }, ownerId)
        manualPick = { success: true, result: changed }
      } catch (error) {
        // Lịch đã lưu và đã tự giao, chỉ báo lỗi phần chọn tay để FE cho chọn lại
        manualPick = { success: false, error: this.errorText(error) }
      }
    }

    // ---- Kiểm tra sản xuất: nhập ngày hôm nay, hoặc vừa gỡ việc lắp khung ----
    // Làm SAU khi giao thợ thi công để sản xuất tự né thợ vừa nhận lịch hẹn khách.
    const needProductionCheck = isToday || result.releasedFrames > 0
    const productionCheck = needProductionCheck ? await this.production.topUpProject(projectId, ownerId) : null

    return {
      message: isToday
        ? 'Đã lưu lịch thi công HÔM NAY, hệ thống đã kiểm tra lại phân công sản xuất.'
        : 'Đã lưu lịch thi công chính thức. Thợ và QC đã được ghi nhận lịch hẹn, tới ngày task tự mở.',
      scheduleMode: isToday ? 'TODAY' : 'FUTURE',
      schedule: { installScheduledAt: installAt, expectedDeliveryAt: result.handoverAt },
      warnings: result.warnings,
      installSlot: result.installSlot,
      syncedTasks: result.sync.synced,
      removedTasks: result.sync.removed,
      releasedFrameTasks: result.releasedFrames,
      installAssignment,
      manualPick,
      productionCheck: productionCheck && {
        reason: isToday ? 'INSTALL_TODAY' : 'FRAME_TASKS_REPLANNED',
        ...productionCheck,
      },
    }
  }

  /**
   * Việc thi công còn TODO (chưa bắt đầu): dời theo giờ thi công mới, giữ vị trí tương đối và thời lượng.
   * Việc nào sau khi dời trùng giờ thợ với việc khác, hoặc không còn khung giờ, thì gỡ ra để phân công lại.
   */
  private async syncPendingSiteTasks(
    tx: Prisma.TransactionClient,
    projectId: string,
    oldInstallAt: Date | null,
    installAt: Date,
    handoverAt: Date,
  ) {
    const tasks = await tx.task.findMany({
      where: {
        projectId,
        taskType: TaskType.ON_SITE_INSTALLATION,
        doorId: { not: null },
        status: TaskStatus.TODO,
        startedAt: null,
      },
      include: { door: { select: { code: true } } },
      orderBy: { plannedStartAt: 'asc' },
    })
    const synced: { doorCode: string | undefined; plannedStartAt: string; dueAt: string }[] = []
    const removed: { doorCode: string | undefined; reason: string }[] = []
    if (tasks.length === 0) return { synced, removed }

    const movingIds = tasks.map((t) => t.id)
    const workerIds = [...new Set(tasks.map((t) => t.assignedToId))]
    const busy = await tx.task.findMany({
      where: {
        assignedToId: { in: workerIds },
        taskType: { notIn: NO_APPOINTMENT_TASK_TYPES },
        status: { in: ACTIVE_TASK_STATUSES },
        dueAt: { not: null },
        id: { notIn: movingIds },
      },
      select: { assignedToId: true, plannedStartAt: true, assignedAt: true, dueAt: true },
    })
    const placed = new Map<string, { start: Date; end: Date }[]>() // các việc đã dời xong của cùng thợ

    for (const t of tasks) {
      if (!t.plannedStartAt || !t.dueAt) continue
      const durationMs = t.dueAt.getTime() - t.plannedStartAt.getTime()
      const offsetMs = oldInstallAt ? Math.max(0, t.plannedStartAt.getTime() - oldInstallAt.getTime()) : 0
      let start = new Date(installAt.getTime() + offsetMs)
      let end = new Date(start.getTime() + durationMs)
      if (end.getTime() > handoverAt.getTime()) end = handoverAt
      if (end.getTime() - start.getTime() < MINUTE_MS) {
        start = installAt
        end = new Date(Math.min(installAt.getTime() + durationMs, handoverAt.getTime()))
      }

      const mine = placed.get(t.assignedToId) ?? []
      const conflict =
        end.getTime() - start.getTime() < MINUTE_MS ||
        busy.some(
          (b) => b.assignedToId === t.assignedToId && b.dueAt && rangesOverlap(start, end, taskStart(b), b.dueAt),
        ) ||
        mine.some((m) => rangesOverlap(start, end, m.start, m.end))

      if (conflict) {
        await tx.task.delete({ where: { id: t.id } })
        removed.push({
          doorCode: t.door?.code,
          reason: 'Sau khi dời lịch bị trùng giờ thợ hoặc hết khung giờ, sẽ phân công lại.',
        })
        continue
      }
      await tx.task.update({
        where: { id: t.id },
        data: { plannedStartAt: start, dueAt: end, overdueNotifiedAt: null, startOverdueNotifiedAt: null },
      })
      mine.push({ start, end })
      placed.set(t.assignedToId, mine)
      synced.push({ doorCode: t.door?.code, plannedStartAt: start.toISOString(), dueAt: end.toISOString() })
    }
    return { synced, removed }
  }

  // ===========================================================================
  // 3. TỰ PHÂN CÔNG THỢ THI CÔNG + QC HIỆN TRƯỜNG
  // ===========================================================================
  async runSafely(projectId: string, ownerId: string) {
    try {
      return await this.run(projectId, ownerId, false)
    } catch (error) {
      return { success: false as const, error: this.errorText(error) }
    }
  }

  async run(projectId: string, ownerId: string, dryRun = false) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        code: true,
        status: true,
        hasFixedInstallTime: true,
        installScheduledAt: true,
        expectedDeliveryAt: true,
        surveyQcId: true,
        productionQcId: true,
        installQcId: true,
        autoAssignmentConfigSnapshot: true,
        doors: { select: { id: true, code: true, siteQcStatus: true }, orderBy: { code: 'asc' } },
      },
    })
    if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    if (!ASSIGN_RUNNABLE.includes(project.status)) {
      throw new BadRequestException(
        `Chỉ tự phân công thi công khi dự án ở ${ASSIGN_RUNNABLE.join(' / ')} (hiện tại: ${project.status}).`,
      )
    }
    if (!project.hasFixedInstallTime || !project.installScheduledAt || !project.expectedDeliveryAt) {
      throw new BadRequestException(
        'Dự án chưa có lịch thi công chính thức. Hãy lưu ngày giờ thi công trước (PATCH /install-assignment/projects/{id}/schedule).',
      )
    }

    // Ưu tiên snapshot lưu trên dự án lúc chốt sản xuất (không hồi tố)
    const cfg = this.resolveConfig(await this.configService.get(), project.autoAssignmentConfigSnapshot)
    const now = new Date()
    const start = new Date(Math.max(now.getTime(), project.installScheduledAt.getTime()))
    const end = project.expectedDeliveryAt
    if (end.getTime() - start.getTime() < 2 * MINUTE_MS) {
      throw new BadRequestException(`Khung giờ thi công (${fmtVn(start)} - ${fmtVn(end)}) quá ngắn, hãy giao tay.`)
    }
    const window = `${fmtVn(start)} - ${fmtVn(end)}`
    const steps: InstallStepResult[] = []
    let toRelease: YieldTask[] = []
    const affectedProjects = new Set<string>()

    // ---------------- Thợ thi công ----------------
    const existing = await this.prisma.task.findMany({
      where: { projectId, taskType: TaskType.ON_SITE_INSTALLATION, doorId: { not: null } },
      select: { doorId: true },
    })
    const hasTask = new Set(existing.map((t) => t.doorId))
    const doorsToAssign = project.doors.filter((d) => d.siteQcStatus !== QcItemStatus.PASSED && !hasTask.has(d.id))

    if (doorsToAssign.length === 0) {
      steps.push({ step: 'INSTALLER', status: 'SKIPPED', message: 'Mọi bộ cửa đã có thợ thi công.' })
    } else {
      const { workers, yieldable } = await this.loadInstallers(projectId)
      const scale = getScaleRule(project.doors.length, cfg).scale
      const plan = planInstallAssignments(workers, doorsToAssign, start, end, scale)
      const unassignedCodes = plan.unassigned.map((u) => u.doorCode)
      const reasons = [...new Set(plan.unassigned.map((u) => u.reason))].join(' ')

      // Việc lắp khung chưa bắt đầu (dự án khác) trùng khung giờ thợ vừa nhận lịch hẹn khách thì nhường
      toRelease = []
      for (const a of plan.assignments) {
        for (const y of yieldable.get(a.workerId) ?? []) {
          if (rangesOverlap(a.start, a.end, y.start, y.end) && !toRelease.some((r) => r.id === y.id)) {
            toRelease.push(y)
          }
        }
      }
      const yieldText =
        toRelease.length > 0
          ? ` Nhường ${toRelease.length} việc lắp khung chưa bắt đầu của dự án khác (${[
              ...new Set(toRelease.map((y) => y.projectCode)),
            ].join(', ')}) để sản xuất xếp lại cho thợ rảnh.`
          : ''

      if (plan.assignments.length === 0) {
        steps.push({
          step: 'INSTALLER',
          status: 'UNASSIGNED',
          message: `Chưa giao được bộ: ${unassignedCodes.join(', ')}. ${reasons} Hãy giao tay hoặc dời lịch.`,
        })
      } else if (dryRun) {
        steps.push({
          step: 'INSTALLER',
          status: 'PLANNED',
          message: this.installerMessage(plan.mode, plan.workers, unassignedCodes, true) + yieldText,
          detail: {
            mode: plan.mode,
            assignments: plan.assignments.map((a) => ({
              doorCode: a.doorCode,
              workerName: a.workerName,
              start: a.start.toISOString(),
              end: a.end.toISOString(),
            })),
            unassigned: plan.unassigned,
            willYield: toRelease.map((y) => ({
              projectCode: y.projectCode,
              doorCode: y.doorCode,
              start: y.start.toISOString(),
              end: y.end.toISOString(),
            })),
          },
        })
      } else {
        try {
          if (toRelease.length > 0) {
            await this.releaseYieldedTasks(toRelease, ownerId, project)
            for (const y of toRelease) affectedProjects.add(y.projectId)
          }
          const dto = {
            assignments: plan.assignments.map((a) => ({
              doorId: a.doorId,
              installerId: a.workerId,
              durationMinutes: Math.min(a.minutes, MAX_DURATION_MINUTES),
              plannedStartAt: a.start.toISOString(),
            })),
          } as AssignDoorsDto
          await this.doorAssignments.assign(projectId, 'SITE', dto, ownerId)
          steps.push({
            step: 'INSTALLER',
            status: unassignedCodes.length > 0 ? 'UNASSIGNED' : 'ASSIGNED',
            message:
              this.installerMessage(plan.mode, plan.workers, unassignedCodes, false) +
              (unassignedCodes.length > 0 ? ` ${reasons}` : '') +
              yieldText,
            detail: { mode: plan.mode, workers: plan.workers, unassigned: plan.unassigned },
          })
        } catch (error) {
          steps.push({ step: 'INSTALLER', status: 'UNASSIGNED', message: this.errorText(error) })
        }
      }
    }

    // Việc lắp khung vừa nhường: xếp lại cho thợ rảnh (kể cả khi giao thi công bị lỗi, để không bỏ trống sản xuất)
    for (const pid of affectedProjects) {
      await this.production.topUpProject(pid, ownerId)
    }

    // ---------------- QC hiện trường ----------------
    steps.push(await this.assignQc(project, cfg, start, end, dryRun))

    const success = steps.every((s) => s.status !== 'UNASSIGNED')
    const report = {
      success,
      dryRun,
      plan: { start: start.toISOString(), end: end.toISOString(), window },
      yieldedFrameTasks: toRelease.map((y) => ({
        projectCode: y.projectCode,
        doorCode: y.doorCode,
        start: y.start.toISOString(),
        end: y.end.toISOString(),
      })),
      steps,
    }
    if (!dryRun) await this.persistAndNotify(project, ownerId, report, success)
    return report
  }

  /** Gỡ các việc lắp khung chưa bắt đầu của dự án khác để nhường thợ cho lịch hẹn thi công */
  private async releaseYieldedTasks(items: YieldTask[], ownerId: string, forProject: { id: string; code: string }) {
    await this.prisma.$transaction(async (tx) => {
      await tx.task.deleteMany({
        where: { id: { in: items.map((i) => i.id) }, status: TaskStatus.TODO, startedAt: null },
      })
      for (const pid of new Set(items.map((i) => i.projectId))) await this.syncInstallers(tx, pid)
      await tx.auditLog.create({
        data: {
          userId: ownerId,
          action: 'YIELD_FRAME_TASKS_FOR_INSTALL_APPOINTMENT',
          targetEntity: 'Project',
          targetId: forProject.id,
          metaData: {
            forProjectCode: forProject.code,
            released: items.map((i) => ({
              projectCode: i.projectCode,
              doorCode: i.doorCode,
              workerId: i.workerId,
              start: i.start.toISOString(),
              end: i.end.toISOString(),
            })),
          } as unknown as Prisma.InputJsonValue,
        },
      })
    })
    void this.notificationsService
      ?.sendToRoles([UserRole.SHOP_OWNER], {
        title: 'Nhường thợ lắp khung cho lịch hẹn thi công',
        content:
          `Thợ nhận lịch hẹn thi công ${forProject.code} nên ${items.length} việc lắp khung chưa bắt đầu ` +
          `(${[...new Set(items.map((i) => i.projectCode))].join(', ')}) được gỡ và xếp lại cho thợ rảnh.`,
        type: NotificationType.TASK_OVERDUE,
        referenceType: 'Project',
        referenceId: forProject.id,
        metadata: { kind: 'FRAME_TASKS_YIELDED', projectId: forProject.id, projectCode: forProject.code },
      })
      .catch(() => undefined)
  }

  /** Chọn QC hiện trường (không ghi DB). Dùng chung cho preview và run() để hai bên luôn khớp */
  private async chooseQc(
    project: {
      id: string
      status: ProjectStatus
      surveyQcId: string | null
      productionQcId: string | null
      installQcId: string | null
    },
    cfg: AutoAssignmentConfigValues,
    start: Date,
    end: Date,
  ): Promise<{ qc?: { id: string; fullName: string }; keep: boolean; reason: string }> {
    const qcUsers = await this.prisma.user.findMany({
      where: { role: UserRole.QC_INSPECTOR, isActive: true },
      select: { id: true, fullName: true },
      orderBy: { fullName: 'asc' },
    })
    if (qcUsers.length === 0) return { keep: false, reason: 'Không có tài khoản QC nào đang hoạt động.' }

    const current = project.installQcId ? qcUsers.find((q) => q.id === project.installQcId) : undefined
    if (current) {
      return { qc: current, keep: true, reason: `Dự án đã có QC hiện trường ${current.fullName}, giữ nguyên.` }
    }

    const ids = qcUsers.map((q) => q.id)
    const [otherManufacturing, related] = await Promise.all([
      this.prisma.project.count({ where: { status: ProjectStatus.MANUFACTURING, id: { not: project.id } } }),
      this.prisma.project.findMany({
        where: {
          id: { not: project.id },
          status: { in: QC_ACTIVE_PROJECT_STATUSES },
          OR: [{ installQcId: { in: ids } }, { productionQcId: { in: ids } }],
        },
        select: {
          status: true,
          installQcId: true,
          productionQcId: true,
          installScheduledAt: true,
          expectedDeliveryAt: true,
        },
      }),
    ])

    const candidates: InstallQcCandidate[] = qcUsers.map((q) => {
      // Chỉ tính công trình ĐANG chạy (không tính dự án đã QC_PASSED) để tải phản ánh đúng việc còn dở
      const site = related.filter((p) => p.installQcId === q.id && QC_BUSY_STATUSES.includes(p.status))
      const production = related.filter((p) => p.productionQcId === q.id && p.status === ProjectStatus.MANUFACTURING)
      return {
        id: q.id,
        fullName: q.fullName,
        load: site.length + production.length,
        productionLoad: production.length,
        busy: site.flatMap((p) =>
          p.installScheduledAt && p.expectedDeliveryAt
            ? [{ start: p.installScheduledAt, end: p.expectedDeliveryAt }]
            : [],
        ),
      }
    })

    // Dự án này còn MANUFACTURING (xưởng vẫn đang chạy) thì cũng tính, để không rút hết QC ra công trình
    const workshopProjects = otherManufacturing + (project.status === ProjectStatus.MANUFACTURING ? 1 : 0)
    const pick = pickInstallQc(
      candidates,
      [project.productionQcId, project.surveyQcId],
      requiredWorkshopQc(workshopProjects, cfg),
      start,
      end,
    )
    if (!pick.qc) return { keep: false, reason: pick.reason }
    return { qc: { id: pick.qc.id, fullName: pick.qc.fullName }, keep: false, reason: pick.reason }
  }

  private async assignQc(
    project: {
      id: string
      code: string
      status: ProjectStatus
      surveyQcId: string | null
      productionQcId: string | null
      installQcId: string | null
    },
    cfg: AutoAssignmentConfigValues,
    start: Date,
    end: Date,
    dryRun: boolean,
  ): Promise<InstallStepResult> {
    const c = await this.chooseQc(project, cfg, start, end)
    if (!c.qc) return { step: 'QC', status: 'UNASSIGNED', message: c.reason }
    if (c.keep) return { step: 'QC', status: 'SKIPPED', message: c.reason }
    if (dryRun) {
      return {
        step: 'QC',
        status: 'PLANNED',
        message: `Sẽ giao QC ${c.qc.fullName} (${c.reason}).`,
        detail: { qcId: c.qc.id },
      }
    }

    await this.prisma.project.update({ where: { id: project.id }, data: { installQcId: c.qc.id } })
    void this.notificationsService
      ?.notifyProjectAssigned({
        userId: c.qc.id,
        role: UserRole.QC_INSPECTOR,
        projectCode: project.code,
        projectId: project.id,
      })
      .catch(() => undefined)
    return {
      step: 'QC',
      status: 'ASSIGNED',
      message: `Đã giao QC hiện trường ${c.qc.fullName} (${c.reason}).`,
      detail: { qcId: c.qc.id },
    }
  }

  /**
   * Thợ thi công kèm điểm bận, các khung giờ đang giữ và cờ "đã lắp khung dự án này".
   * Việc sản xuất không có lịch hẹn khách nên không tính là việc bận.
   */
  private async loadInstallers(projectId: string) {
    const yieldable = new Map<string, YieldTask[]>()
    const users = await this.prisma.user.findMany({
      where: { role: UserRole.ON_SITE_INSTALLER, isActive: true },
      select: { id: true, fullName: true },
      orderBy: { fullName: 'asc' },
    })
    if (users.length === 0) return { workers: [] as InstallWorker[], yieldable }
    const ids = users.map((u) => u.id)

    const [tasks, frameTasks] = await Promise.all([
      this.prisma.task.findMany({
        where: { assignedToId: { in: ids }, status: { in: ACTIVE_TASK_STATUSES } },
        select: {
          id: true,
          assignedToId: true,
          projectId: true,
          taskType: true,
          status: true,
          startedAt: true,
          plannedStartAt: true,
          assignedAt: true,
          dueAt: true,
          project: { select: { code: true } },
          door: { select: { code: true } },
        },
      }),
      this.prisma.task.findMany({
        where: { projectId, taskType: TaskType.FRAME_ASSEMBLY, doorId: { not: null } },
        select: { assignedToId: true },
      }),
    ])
    const builders = new Set(frameTasks.map((t) => t.assignedToId))
    type TaskRow = (typeof tasks)[number]

    const workers = users.map((u): InstallWorker => {
      const mine = tasks.filter((t) => t.assignedToId === u.id)
      const hard = mine.filter((t) => !NO_APPOINTMENT_TASK_TYPES.includes(t.taskType))
      const slot = (t: TaskRow) => (t.dueAt ? [{ start: taskStart(t), end: t.dueAt }] : [])
      yieldable.set(
        u.id,
        mine
          .filter(() => false)
          .map((t) => ({
            id: t.id,
            projectId: t.projectId,
            projectCode: t.project.code,
            doorCode: t.door?.code ?? null,
            workerId: u.id,
            start: taskStart(t),
            end: t.dueAt as Date,
          })),
      )
      return {
        id: u.id,
        fullName: u.fullName,
        load: mine.length,
        busy: hard.flatMap(slot),
        // Việc gặp khách ở dự án KHÁC. Việc cùng dự án (chạy lại) không loại thợ
        customerBusy: hard.filter((t) => CUSTOMER_FACING.has(t.taskType) && t.projectId !== projectId).flatMap(slot),
        builtFrame: builders.has(u.id),
      }
    })
    return { workers, yieldable }
  }

  private installerMessage(
    mode: 'SINGLE' | 'SPLIT',
    workers: { name: string; doors: number }[],
    unassignedCodes: string[],
    planned: boolean,
  ) {
    const verb = planned ? 'Sẽ giao' : 'Đã giao'
    const total = workers.reduce((s, w) => s + w.doors, 0)
    const base =
      mode === 'SINGLE'
        ? `${verb} ${total} bộ cửa cho thợ thi công ${workers[0]?.name}.`
        : `${verb} ${total} bộ cửa cho ${workers.length} thợ thi công: ${workers.map((w) => `${w.name} (${w.doors} bộ)`).join(', ')}.`
    return unassignedCodes.length > 0 ? `${base} Chưa giao được: ${unassignedCodes.join(', ')}.` : base
  }

  private errorText(error: unknown): string {
    if (error && typeof error === 'object' && 'getResponse' in error) {
      const res = (error as { getResponse: () => unknown }).getResponse()
      if (typeof res === 'string') return res
      if (res && typeof res === 'object' && 'message' in res) {
        const m = res.message
        if (Array.isArray(m)) return m.filter((x): x is string => typeof x === 'string').join('; ')
        if (typeof m === 'string') return m
      }
    }
    return error instanceof Error ? error.message : 'Lỗi không xác định khi giao việc.'
  }

  private async persistAndNotify(
    project: { id: string; code: string },
    ownerId: string,
    report: { success: boolean; steps: InstallStepResult[] },
    success: boolean,
  ) {
    await this.prisma.project.update({
      where: { id: project.id },
      data: {
        installAssignmentReport: { runAt: new Date().toISOString(), ...report } as unknown as Prisma.InputJsonValue,
      },
    })
    await this.prisma.auditLog.create({
      data: {
        userId: ownerId,
        action: 'AUTO_ASSIGN_INSTALLATION',
        targetEntity: 'Project',
        targetId: project.id,
        metaData: { projectCode: project.code, success, steps: report.steps } as unknown as Prisma.InputJsonValue,
      },
    })
    if (!success) {
      const problems = report.steps.filter((s) => s.status === 'UNASSIGNED').map((s) => s.message)
      void this.notificationsService
        ?.sendToRoles([UserRole.SHOP_OWNER], {
          title: 'Tự phân công thi công chưa đủ người',
          content: `Dự án ${project.code}: ${problems.join(' | ')}`,
          type: NotificationType.TASK_OVERDUE,
          referenceType: 'Project',
          referenceId: project.id,
          metadata: { kind: 'AUTO_ASSIGN_INSTALL_INCOMPLETE', projectId: project.id, projectCode: project.code },
        })
        .catch(() => undefined)
    }
  }

  // ===========================================================================
  // 4. THỢ CHỐT CA CUỐI NGÀY (công trình làm nhiều ngày)
  // ===========================================================================
  async endShift(projectId: string, userId: string, note?: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        code: true,
        status: true,
        installScheduledAt: true,
        expectedDeliveryAt: true,
        autoAssignmentConfigSnapshot: true,
      },
    })
    if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    if (project.status !== ProjectStatus.INSTALLING) {
      throw new BadRequestException(`Chỉ chốt ca khi dự án đang INSTALLING (hiện tại: ${project.status}).`)
    }

    const siteWhere = { projectId, taskType: TaskType.ON_SITE_INSTALLATION, doorId: { not: null } }
    const [mine, myPending, totalDoors, doneDoors, worker, cfg] = await Promise.all([
      this.prisma.task.count({ where: { ...siteWhere, assignedToId: userId } }),
      this.prisma.task.count({
        where: { ...siteWhere, assignedToId: userId, status: { in: ACTIVE_TASK_STATUSES } },
      }),
      this.prisma.door.count({ where: { projectId } }),
      this.prisma.task.count({ where: { ...siteWhere, status: TaskStatus.DONE } }),
      this.prisma.user.findUnique({ where: { id: userId }, select: { fullName: true } }),
      this.configService.get(),
    ])
    if (mine === 0) throw new ForbiddenException('Bạn không được giao bộ cửa nào của công trình này.')

    const progress = computeSiteProgress({
      now: new Date(),
      installAt: project.installScheduledAt,
      handoverAt: project.expectedDeliveryAt,
      totalDoors,
      doneDoors,
      nearPercent: readNearPercent(project.autoAssignmentConfigSnapshot, cfg.nearDeadlinePercent),
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'END_OF_DAY_SHIFT',
        targetEntity: 'Project',
        targetId: projectId,
        metaData: {
          projectCode: project.code,
          note: note ?? null,
          myPendingDoors: myPending,
          totalDoors,
          doneDoors,
          progress,
        } as unknown as Prisma.InputJsonValue,
      },
    })

    if (progress.level !== 'NORMAL') {
      const isRed = progress.level === 'RED'
      void this.notificationsService
        ?.sendToRoles([UserRole.SHOP_OWNER], {
          title: isRed ? 'KHẨN: Thi công cần bù tiến độ' : 'Thi công sắp tới hạn',
          content:
            `Dự án ${project.code}: sau ca hôm nay thợ ${worker?.fullName ?? ''} còn ${progress.remainingDoors}/${totalDoors} bộ chưa xong, ` +
            `quỹ giờ còn ${progress.remainingHours}h, cần khoảng ${progress.requiredHours}h.` +
            (isRed ? ' Cần tăng người hoặc tăng ca để kịp bàn giao.' : ''),
          type: NotificationType.TASK_OVERDUE,
          referenceType: 'Project',
          referenceId: projectId,
          metadata: {
            kind: isRed ? 'SITE_PROGRESS_RED' : 'SITE_PROGRESS_YELLOW',
            projectId,
            projectCode: project.code,
            ...progress,
          },
        })
        .catch(() => undefined)
    }

    return {
      message: 'Đã chốt ca cuối ngày.',
      progress,
      totalDoors,
      doneDoors,
      myPendingDoors: myPending,
    }
  }

  // ===========================================================================
  // 5. LỊCH HẸN THI CÔNG: chủ xưởng / QC / thợ xem (kể cả chưa tới ngày)
  // ===========================================================================
  /**
   * - ON_SITE_INSTALLER: chỉ lịch có bộ cửa giao cho mình (và chỉ bộ cửa của mình)
   * - QC_INSPECTOR     : lịch dự án mình là QC hiện trường (installQcId)
   * - SHOP_OWNER       : mọi lịch, kể cả lịch dự kiến chưa chốt (isOfficialSchedule = false)
   * Task của thợ chỉ hiện trong my-tasks từ 00:00 (giờ VN) của ngày hẹn; API này cho xem trước.
   */
  async myAppointments(user: { id: string; role: UserRole }, now = new Date()) {
    const openFrom = startOfVnDay(now)
    // Thợ / QC chỉ thấy lịch chính thức; chủ xưởng thấy cả lịch dự kiến chưa chốt (isOfficialSchedule = false)
    const officialOnly = user.role !== UserRole.SHOP_OWNER
    const base: Prisma.ProjectWhereInput = {
      status: { in: APPOINTMENT_STATUSES },
      ...(officialOnly && { hasFixedInstallTime: true }),
      installScheduledAt: { not: null },
      OR: [{ status: ProjectStatus.INSTALLING }, { installScheduledAt: { gte: openFrom } }],
    }
    const scope: Prisma.ProjectWhereInput =
      user.role === UserRole.ON_SITE_INSTALLER
        ? {
            tasks: {
              some: {
                assignedToId: user.id,
                taskType: TaskType.ON_SITE_INSTALLATION,
                status: { in: ACTIVE_TASK_STATUSES },
              },
            },
          }
        : user.role === UserRole.QC_INSPECTOR
          ? { installQcId: user.id }
          : {}

    const projects = await this.prisma.project.findMany({
      where: { AND: [base, scope] },
      select: {
        id: true,
        code: true,
        name: true,
        clientName: true,
        clientPhone: true,
        clientAddress: true,
        status: true,
        installScheduledAt: true,
        expectedDeliveryAt: true,
        hasFixedInstallTime: true,
        installQcId: true,
      },
      orderBy: { installScheduledAt: 'asc' },
    })
    if (projects.length === 0) return { total: 0, today: 0, appointments: [] }

    const tasks = await this.prisma.task.findMany({
      where: {
        projectId: { in: projects.map((p) => p.id) },
        taskType: TaskType.ON_SITE_INSTALLATION,
        doorId: { not: null },
        status: { in: ACTIVE_TASK_STATUSES },
        ...(user.role === UserRole.ON_SITE_INSTALLER && { assignedToId: user.id }),
      },
      select: {
        projectId: true,
        assignedToId: true,
        status: true,
        plannedStartAt: true,
        dueAt: true,
        assignedTo: { select: { id: true, fullName: true, phone: true } },
        door: { select: { code: true } },
      },
      orderBy: { plannedStartAt: 'asc' },
    })

    const qcIds = [...new Set(projects.map((p) => p.installQcId).filter((id): id is string => !!id))]
    const qcUsers = qcIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: qcIds } },
          select: { id: true, fullName: true, phone: true },
        })
      : []
    const qcMap = new Map(qcUsers.map((u) => [u.id, u]))

    const appointments = projects.map((p) => {
      const installAt = p.installScheduledAt as Date
      const opensAt = startOfVnDay(installAt)
      const dayArrived = now.getTime() >= opensAt.getTime()
      const projectReady = p.status === ProjectStatus.READY_TO_SHIP || p.status === ProjectStatus.INSTALLING

      const byWorker = new Map<string, { id: string; fullName: string; phone: string; doors: string[] }>()
      for (const t of tasks.filter((x) => x.projectId === p.id)) {
        const cur = byWorker.get(t.assignedToId) ?? { ...t.assignedTo, doors: [] }
        if (t.door?.code) cur.doors.push(t.door.code)
        byWorker.set(t.assignedToId, cur)
      }

      return {
        projectId: p.id,
        projectCode: p.code,
        projectName: p.name,
        projectStatus: p.status,
        client: { name: p.clientName, phone: p.clientPhone, address: p.clientAddress },
        installScheduledAt: installAt,
        expectedDeliveryAt: p.expectedDeliveryAt,
        /** true = lịch chủ xưởng đã chốt; false = mốc dự kiến hệ thống tự tính */
        isOfficialSchedule: p.hasFixedInstallTime,
        isToday: isSameVnDay(installAt, now),
        /** Từ thời điểm này task tự hiện trong my-tasks của thợ */
        taskOpensAt: opensAt,
        taskVisibleToWorker: dayArrived,
        readyToStart: dayArrived && projectReady,
        blockedReason: !dayArrived
          ? 'Chưa tới ngày hẹn, đến ngày task tự mở'
          : !projectReady
            ? 'Xưởng chưa xuất (QC chưa chuyển READY_TO_SHIP)'
            : null,
        qc: p.installQcId ? (qcMap.get(p.installQcId) ?? null) : null,
        installers: [...byWorker.values()],
      }
    })

    return { total: appointments.length, today: appointments.filter((a) => a.isToday).length, appointments }
  }

  // ===========================================================================
  // 6. CHỜ DỜI LỊCH THI CÔNG (thi công dở dang sau chốt ca)
  // ===========================================================================
  /** Dự án INSTALLING có giờ thi công <= now và còn task thi công TODO chưa bắt đầu */
  async rescheduleNeeded(now = new Date()) {
    const projects = await this.prisma.project.findMany({
      where: {
        status: ProjectStatus.INSTALLING,
        installScheduledAt: { not: null, lte: now },
        tasks: {
          some: {
            taskType: TaskType.ON_SITE_INSTALLATION,
            doorId: { not: null },
            status: TaskStatus.TODO,
            startedAt: null,
          },
        },
      },
      select: {
        id: true,
        code: true,
        installScheduledAt: true,
        doors: { select: { siteQcStatus: true } },
      },
      orderBy: { installScheduledAt: 'asc' },
    })
    const items = projects.map((p) => ({
      projectId: p.id,
      projectCode: p.code,
      installScheduledAt: p.installScheduledAt,
      doorsNotPassed: p.doors.filter((d) => d.siteQcStatus !== QcItemStatus.PASSED).length,
    }))
    return { total: items.length, items }
  }
}
