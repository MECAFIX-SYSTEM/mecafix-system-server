/* eslint-disable @typescript-eslint/no-unused-vars */
/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion */
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common'
import { Prisma, ProjectStatus, TaskStatus, TaskType, UserRole } from '@prisma/client'
import { PrismaService } from '../../database/prisma.service'
// [SỬA] thêm startOfVnDay
import { ACTIVE_TASK_STATUSES, startOfVnDay } from '../door-assignments/door-task.constants'
import { fmtVn } from '../door-assignments/door-assignment-schedule.util'
import { NotificationsService } from '../notifications/notifications.service'
import { AutoAssignmentConfigValues } from '../system-config/auto-assignment-config.defaults'
import {
  SlotFitResult,
  checkSlotFitsWorkDay,
  isSurveyConflict,
  qcAvailableForSurvey,
  requiredWorkshopQc,
} from '../system-config/auto-assignment.calculator'
import { snapToWork } from '../productionAssignment/working-time.util'
import { AutoAssignmentConfigService } from '../system-config/autoassignmentconfig.service'

import { ChangeSurveyAssigneeDto } from './dto/change-survey-assignee.dto'
import { PreviewSurveySlotDto } from './dto/preview-survey-slot.dto'
type Db = Prisma.TransactionClient | PrismaService

const MINUTE_MS = 60_000
const DAY_MS = 86_400_000
/** Quét các ca đo của thợ trong N ngày tới để gợi ý mốc giờ trống */
const SUGGEST_LOOKAHEAD_DAYS = 14
const MAX_SUGGEST_ITERATIONS = 20
/** Sai lệch đồng hồ cho phép khi so "giờ đo không được ở quá khứ" */
const START_TOLERANCE_MS = 60_000
/** Action audit log ghi lại mỗi lần tự động phân công (có metaData.lockMinutes) */
const AUTO_ASSIGN_AUDIT_ACTION = 'AUTO_ASSIGN_SURVEYOR'

const isSerializationFailure = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034'

const countBy = (ids: (string | null)[]) => {
  const map = new Map<string, number>()
  for (const id of ids) if (id) map.set(id, (map.get(id) ?? 0) + 1)
  return map
}

/** Khoảng thời gian một thợ đang bị giữ lịch (ms) */
interface Interval {
  start: number
  end: number
}

/** Ca [t, t + lock) có chồng với khoảng đang giữ không (chạm biên là hợp lệ) */
const slotOverlaps = (t: number, lockMs: number, iv: Interval) => t < iv.end && iv.start < t + lockMs

/**
- Tìm thợ rảnh tại giờ requestedAt, dựa trên KHOẢNG giữ lịch.
- Nếu tất cả đều kín: gợi ý mốc trống gần nhất (lặp tới khi thật sự có thợ rảnh).
 */
function findFreeSurveyors(requestedAt: Date, intervals: Map<string, Interval[]>, lockMs: number) {
  const freeAt = (t: number) =>
    [...intervals.entries()].filter(([, list]) => !list.some((iv) => slotOverlaps(t, lockMs, iv))).map(([id]) => id)

  const available = freeAt(requestedAt.getTime())
  if (available.length > 0 || intervals.size === 0) {
    return { availableSurveyorIds: available, suggestedAt: null as Date | null }
  }

  let t = requestedAt.getTime()
  for (let i = 0; i < MAX_SUGGEST_ITERATIONS; i++) {
    // Mỗi thợ: mốc kết thúc muộn nhất trong các khoảng đang chặn giờ t. Lấy mốc sớm nhất giữa các thợ.
    const candidates: number[] = []
    for (const list of intervals.values()) {
      const blocking = list.filter((iv) => slotOverlaps(t, lockMs, iv))
      if (blocking.length > 0) candidates.push(Math.max(...blocking.map((iv) => iv.end)))
    }
    if (candidates.length === 0) break
    t = Math.min(...candidates)
    if (freeAt(t).length > 0) return { availableSurveyorIds: [], suggestedAt: new Date(t) }
  }
  return { availableSurveyorIds: [], suggestedAt: null as Date | null }
}

export interface PlanOptions {
  /** Bỏ qua ca đo của chính dự án này khi quét trùng lịch */
  excludeProjectId?: string
  /** Ưu tiên giữ thợ này nếu họ vẫn rảnh ở khung giờ mới */
  preferSurveyorId?: string | null
  /** Ưu tiên giữ QC này nếu họ vẫn được phép đi cùng */
  preferQcId?: string | null
  expectedDeliveryAt?: Date | null
  installScheduledAt?: Date | null
}

export interface SurveySlotPlan {
  surveyAt: Date
  lockMinutes: number
  surveyor: { id: string; fullName: string } | null
  qc: { id: string; fullName: string } | null
  /** true = "Chưa có người đo (Trùng lịch)" */
  surveyorConflict: boolean
  /** Mốc giờ trống gần nhất khi tất cả thợ đều kín lịch */
  suggestedAt: Date | null
  /** true = không điều được QC đi cùng (giữ QC ở xưởng hoặc hết QC rảnh) */
  qcHeldAtWorkshop: boolean
  /** appointmentsThatDay = số ca đo KHÁC của thợ trong NGÀY (giờ VN) của ca này */
  availableSurveyors: { id: string; fullName: string; activeTasks: number; appointmentsThatDay: number }[]
  /** QC rảnh trong ca, chủ xưởng chọn để đổi */
  availableQcs: { id: string; fullName: string }[]
  /** true = có thợ rảnh, chủ xưởng được chọn người khác */
  canEditSurveyor: boolean
  canEditQc: boolean
  /** Ca đo có nằm gọn trong giờ hành chính không (fits = false thì đã có cảnh báo trong warnings) */
  slotFit: SlotFitResult
  warnings: string[]
}

@Injectable()
export class SurveyAssignmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AutoAssignmentConfigService,
    @Optional()
    @Inject(forwardRef(() => NotificationsService))
    private readonly notificationsService?: NotificationsService,
  ) {}

  // ---------------------------------------------------------------------------
  // Kiểm tra ngày bàn giao (chặn cứng) + cảnh báo định mức (mềm)
  // ---------------------------------------------------------------------------
  private assertDelivery(surveyAt: Date, deliveryAt: Date, cfg: AutoAssignmentConfigValues) {
    const minDelivery = new Date(surveyAt.getTime() + cfg.surveySlotLockMinutes * MINUTE_MS)
    if (deliveryAt.getTime() <= minDelivery.getTime()) {
      throw new BadRequestException(
        `Ngày giờ bàn giao dự kiến (${fmtVn(deliveryAt)}) phải sau giờ hẹn đo cộng ${cfg.surveySlotLockMinutes} phút (${fmtVn(minDelivery)}).`,
      )
    }
  }

  /** Dùng cho ProjectsService trước khi lưu dự án */
  async assertDeliveryAfterSurvey(surveyAt: Date, deliveryAt: Date) {
    this.assertDelivery(surveyAt, deliveryAt, await this.config.get())
  }

  /**
- [MỚI] Dùng cho ProjectsService.assignSurveyor khi chủ xưởng ĐỔI TAY QC đi đo:
- QC được chọn không được có ca đo khác trùng giờ.
   */
  async assertQcFreeForSurvey(qcId: string, surveyAt: Date, excludeProjectId?: string) {
    const cfg = await this.config.get()
    const rows = await this.prisma.project.findMany({
      where: {
        surveyQcId: qcId,
        status: ProjectStatus.SURVEYING,
        surveyScheduledAt: { not: null },
        ...(excludeProjectId && { id: { not: excludeProjectId } }),
      },
      select: { code: true, surveyScheduledAt: true },
    })
    const clash = rows.find((r) => r.surveyScheduledAt && isSurveyConflict(r.surveyScheduledAt, surveyAt, cfg))
    if (clash?.surveyScheduledAt) {
      throw new ConflictException(
        `QC đã có ca đo ${clash.code} lúc ${fmtVn(clash.surveyScheduledAt)}, trùng với giờ hẹn ${fmtVn(surveyAt)} ` +
          `(mỗi ca khóa ${cfg.surveySlotLockMinutes} phút). Hãy chọn QC khác hoặc đổi giờ.`,
      )
    }
  }

  /** [A4] Tạm tắt cảnh báo định mức 2-4-6 ngày (giữ chữ ký hàm để planSlot không phải sửa) */
  private deliveryWarnings(_surveyAt: Date, _deliveryAt: Date, _cfg: AutoAssignmentConfigValues): string[] {
    return []
  }
  /**
- Với mỗi dự án, lấy lockMinutes của lần TỰ ĐỘNG phân công gần nhất (từ audit log).
- Dùng để nhận ra task khảo sát do hệ thống tự xếp (dueAt = giờ đo + lock cũ),
- từ đó tính lại khoảng khóa theo cấu hình HIỆN TẠI thay vì dueAt cũ trong DB.
   */
  private async getAutoLockMinutesByProject(db: Db, projectIds: string[]) {
    const result = new Map<string, number>()
    if (projectIds.length === 0) return result

    const logs = await db.auditLog.findMany({
      where: {
        action: AUTO_ASSIGN_AUDIT_ACTION,
        targetEntity: 'Project',
        targetId: { in: projectIds },
      },
      orderBy: { createdAt: 'desc' },
      select: { targetId: true, metaData: true },
    })
    for (const log of logs) {
      if (result.has(log.targetId)) continue // log mới nhất đã được xử lý trước
      const meta = log.metaData
      if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
        const value = (meta as Record<string, unknown>).lockMinutes
        if (typeof value === 'number' && Number.isFinite(value)) result.set(log.targetId, value)
      }
    }
    return result
  }

  // ---------------------------------------------------------------------------
  // LẬP KẾ HOẠCH CHO 1 CA ĐO (không ghi DB)
  // ---------------------------------------------------------------------------
  async planSlot(db: Db, surveyAt: Date, opts: PlanOptions = {}): Promise<SurveySlotPlan> {
    const cfg = await this.config.get()
    const lockMs = cfg.surveySlotLockMinutes * MINUTE_MS
    const warnings: string[] = []

    if (surveyAt.getTime() < Date.now() - START_TOLERANCE_MS) {
      warnings.push(`Giờ hẹn đo ${fmtVn(surveyAt)} đã ở quá khứ.`)
    }
    if (opts.expectedDeliveryAt) {
      this.assertDelivery(surveyAt, opts.expectedDeliveryAt, cfg)
      warnings.push(...this.deliveryWarnings(surveyAt, opts.expectedDeliveryAt, cfg))
    }
    if (opts.installScheduledAt) {
      const surveyEnd = new Date(surveyAt.getTime() + lockMs)
      if (surveyEnd.getTime() > opts.installScheduledAt.getTime()) {
        warnings.push(
          `Ca đo kết thúc lúc ${fmtVn(surveyEnd)}, muộn hơn ngày hẹn thi công ${fmtVn(opts.installScheduledAt)}.`,
        )
      }
    }
    // Cảnh báo mềm (KHÔNG chặn): ngoài giờ hành chính hoặc ca không đủ phút tới hết ca
    // (VD ca 08:00-11:00, hẹn 09:00, ca 180 phút -> thiếu 60 phút)
    const slotFit = checkSlotFitsWorkDay(surveyAt, cfg.surveySlotLockMinutes, cfg, 'Ca đo')
    if (slotFit.warning) warnings.push(slotFit.warning)

    // ---- Thợ đo ----
    const surveyors = await db.user.findMany({
      where: { role: UserRole.SURVEYOR, isActive: true },
      select: { id: true, fullName: true },
    })
    const surveyorIds = surveyors.map((s) => s.id)

    // Lấy mọi task khảo sát đang giữ lịch: bắt đầu quanh giờ đo, HOẶC bắt đầu sớm hơn nhưng kéo dài qua giờ đo
    const horizon = new Date(surveyAt.getTime() + SUGGEST_LOOKAHEAD_DAYS * DAY_MS)
    const busyTasks = await db.task.findMany({
      where: {
        taskType: TaskType.SURVEY,
        assignedToId: { in: surveyorIds },
        status: { in: ACTIVE_TASK_STATUSES },
        plannedStartAt: { not: null, lte: horizon },
        OR: [{ plannedStartAt: { gte: new Date(surveyAt.getTime() - lockMs) } }, { dueAt: { gt: surveyAt } }],
        ...(opts.excludeProjectId && { projectId: { not: opts.excludeProjectId } }),
      },
      select: {
        projectId: true,
        assignedToId: true,
        status: true,
        startedAt: true,
        plannedStartAt: true,
        dueAt: true,
      },
    })

    // Nhận diện ca tự động (dueAt = giờ đo + lock lúc đó) để áp cấu hình mới cho ca chưa bắt đầu
    const autoLockByProject = await this.getAutoLockMinutesByProject(db, [
      ...new Set(busyTasks.map((t) => t.projectId)),
    ])

    const intervals = new Map<string, Interval[]>(surveyorIds.map((id) => [id, []]))
    for (const t of busyTasks) {
      if (!t.plannedStartAt) continue
      const start = t.plannedStartAt.getTime()
      const dueMs = t.dueAt?.getTime() ?? 0

      const autoLockMinutes = autoLockByProject.get(t.projectId)
      const isAutoSlotNotStarted =
        t.status === TaskStatus.TODO &&
        t.startedAt === null &&
        autoLockMinutes !== undefined &&
        dueMs - start === autoLockMinutes * MINUTE_MS

      // Ca tự động chưa bắt đầu: khóa đúng theo cấu hình HIỆN TẠI.
      // Ca giao tay (thời hạn dài) hoặc ca đã bắt đầu: giữ dueAt như cũ.
      const end = isAutoSlotNotStarted ? start + lockMs : Math.max(dueMs, start + lockMs)
      intervals.get(t.assignedToId)?.push({ start, end })
    }

    const loadRows = await db.task.findMany({
      where: { assignedToId: { in: surveyorIds }, status: { not: TaskStatus.DONE } },
      select: { assignedToId: true },
    })
    const surveyorLoad = countBy(loadRows.map((t) => t.assignedToId))

    // Số ca đo khác trong NGÀY (giờ VN) của ngày đặt lịch: để chủ xưởng thấy thợ nào cả ngày chưa có hẹn
    const dayStart = startOfVnDay(surveyAt)
    const dayRows = await db.task.findMany({
      where: {
        taskType: TaskType.SURVEY,
        assignedToId: { in: surveyorIds },
        status: { in: ACTIVE_TASK_STATUSES },
        plannedStartAt: { gte: dayStart, lt: new Date(dayStart.getTime() + DAY_MS) },
        ...(opts.excludeProjectId && { projectId: { not: opts.excludeProjectId } }),
      },
      select: { assignedToId: true },
    })
    const dayLoad = countBy(dayRows.map((t) => t.assignedToId))

    const found = findFreeSurveyors(surveyAt, intervals, lockMs)
    const availableSet = new Set(found.availableSurveyorIds)
    const available = surveyors
      .filter((s) => availableSet.has(s.id))
      .map((s) => ({
        id: s.id,
        fullName: s.fullName,
        activeTasks: surveyorLoad.get(s.id) ?? 0,
        appointmentsThatDay: dayLoad.get(s.id) ?? 0,
      }))
      .sort((a, b) => a.activeTasks - b.activeTasks || a.fullName.localeCompare(b.fullName, 'vi'))

    const preferred = opts.preferSurveyorId ? available.find((s) => s.id === opts.preferSurveyorId) : undefined
    const chosen = preferred ?? available[0] ?? null

    let suggestedAt: Date | null = null
    if (!chosen) {
      if (surveyors.length === 0) {
        warnings.unshift('Chưa có thợ đo nào đang hoạt động để phân công.')
      } else {
        // Đẩy vào giờ làm việc (VD mốc kết thúc ca trước = 11:00 là hết ca -> sang 08:00 ngày mai)
        suggestedAt = found.suggestedAt ? snapToWork(found.suggestedAt, cfg) : null
        warnings.unshift(
          `Chưa có người đo (Trùng lịch): mọi thợ đo đều có ca trong ±${cfg.surveySlotLockMinutes} phút quanh ${fmtVn(surveyAt)}.` +
            (suggestedAt ? ` Gợi ý giờ trống gần nhất: ${fmtVn(suggestedAt)}.` : ''),
        )
      }
    }

    // ---- QC đi cùng ----
    let qc: { id: string; fullName: string } | null = null
    let qcHeldAtWorkshop = false
    let availableQcs: { id: string; fullName: string }[] = []

    if (chosen) {
      const qcs = await db.user.findMany({
        where: { role: UserRole.QC_INSPECTOR, isActive: true },
        select: { id: true, fullName: true },
      })
      const qcIds = qcs.map((u) => u.id)
      const manufacturingProjects = await db.project.count({ where: { status: ProjectStatus.MANUFACTURING } })

      const qcProjects = await db.project.findMany({
        where: {
          surveyQcId: { in: qcIds },
          status: ProjectStatus.SURVEYING,
          ...(opts.excludeProjectId && { id: { not: opts.excludeProjectId } }),
        },
        select: { surveyQcId: true, surveyScheduledAt: true },
      })
      const qcLoad = countBy(qcProjects.map((p) => p.surveyQcId))
      // QC đang đi đo ở ca trùng giờ
      const busyQcIds = new Set(
        qcProjects
          .filter((p) => p.surveyQcId && p.surveyScheduledAt && isSurveyConflict(p.surveyScheduledAt, surveyAt, cfg))
          .map((p) => p.surveyQcId),
      )

      const allowedOut = qcAvailableForSurvey(qcs.length, manufacturingProjects, cfg)
      const canSend = allowedOut - busyQcIds.size
      const freeQcs = qcs
        .filter((u) => !busyQcIds.has(u.id))
        .sort((a, b) => (qcLoad.get(a.id) ?? 0) - (qcLoad.get(b.id) ?? 0) || a.fullName.localeCompare(b.fullName, 'vi'))
      if (canSend > 0 && freeQcs.length > 0) {
        availableQcs = freeQcs.map((u) => ({ id: u.id, fullName: u.fullName }))
        // Giữ QC cũ nếu họ vẫn rảnh, tránh đổi người và gửi thông báo thừa mỗi lần "Phân công lại"

        qc = (opts.preferQcId ? freeQcs.find((u) => u.id === opts.preferQcId) : undefined) ?? freeQcs[0]
      } else {
        qcHeldAtWorkshop = true
        warnings.push(
          qcs.length === 0
            ? 'Chưa có QC nào đang hoạt động: thợ đo đi một mình.'
            : `Không điều được QC đi cùng (cần giữ ${requiredWorkshopQc(manufacturingProjects, cfg)} QC ở xưởng hoặc QC đang bận): thợ đo đi một mình.`,
        )
      }
    }

    return {
      surveyAt,
      lockMinutes: cfg.surveySlotLockMinutes,
      surveyor: chosen ? { id: chosen.id, fullName: chosen.fullName } : null,
      qc,
      surveyorConflict: !chosen,
      suggestedAt,
      qcHeldAtWorkshop,
      availableSurveyors: available,
      availableQcs,
      canEditSurveyor: available.length > 0,
      canEditQc: availableQcs.length > 0,
      slotFit,
      warnings,
    }
  }

  // ---------------------------------------------------------------------------
  // API xem trước (không ghi DB)
  // Chủ xưởng dùng availableSurveyors trong kết quả để chọn người đo khác, rồi gọi PATCH /projects/{id}/assign-surveyor
  // ---------------------------------------------------------------------------
  async preview(dto: PreviewSurveySlotDto) {
    const current = dto.projectId
      ? await this.prisma.project.findUnique({
          where: { id: dto.projectId },
          select: { assignedToId: true, surveyQcId: true, installScheduledAt: true },
        })
      : null

    return this.planSlot(this.prisma, new Date(dto.surveyAt), {
      excludeProjectId: dto.projectId,
      preferSurveyorId: current?.assignedToId ?? null,
      preferQcId: current?.surveyQcId ?? null,
      installScheduledAt: current?.installScheduledAt ?? null,
      expectedDeliveryAt: dto.expectedDeliveryAt ? new Date(dto.expectedDeliveryAt) : null,
    })
  }

  // ---------------------------------------------------------------------------
  // [MỚI] LỊCH HẸN ĐO: chủ xưởng / thợ đo / QC cùng xem (kể cả lịch tương lai chưa tới ngày)
  // ---------------------------------------------------------------------------
  /**
- - SURVEYOR: ca đo giao cho mình
- - QC_INSPECTOR: ca đo mình đi cùng (surveyQcId)
- - SHOP_OWNER: tất cả (kèm cờ surveyorConflict)
- Task của thợ đo chỉ hiện ở my-assigned từ 00:00 (giờ VN) của ngày hẹn; API này cho xem trước.
   */
  async myAppointments(user: { id: string; role: UserRole }, now = new Date()) {
    const cfg = await this.config.get()
    const scope: Prisma.ProjectWhereInput =
      user.role === UserRole.SURVEYOR
        ? { assignedToId: user.id }
        : user.role === UserRole.QC_INSPECTOR
          ? { surveyQcId: user.id }
          : {}

    const projects = await this.prisma.project.findMany({
      where: {
        status: { in: [ProjectStatus.PENDING, ProjectStatus.SURVEYING] },
        surveyScheduledAt: { gte: startOfVnDay(now) },
        ...scope,
      },
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
        clientName: true,
        clientPhone: true,
        clientAddress: true,
        surveyScheduledAt: true,
        expectedDeliveryAt: true,
        surveyorConflict: true,
        assignedTo: { select: { id: true, fullName: true, phone: true } },
        surveyQcId: true,
      },
      orderBy: { surveyScheduledAt: 'asc' },
    })
    if (projects.length === 0) return { total: 0, today: 0, appointments: [] }

    const projectIds = projects.map((p) => p.id)
    const qcIds = [...new Set(projects.map((p) => p.surveyQcId).filter((id): id is string => !!id))]
    const [tasks, qcUsers] = await Promise.all([
      this.prisma.task.findMany({
        where: { projectId: { in: projectIds }, taskType: TaskType.SURVEY },
        orderBy: { assignedAt: 'desc' },
        select: { projectId: true, status: true, startedAt: true, plannedStartAt: true, dueAt: true },
      }),
      qcIds.length
        ? this.prisma.user.findMany({
            where: { id: { in: qcIds } },
            select: { id: true, fullName: true, phone: true },
          })
        : Promise.resolve([] as { id: string; fullName: string; phone: string }[]),
    ])
    const latestTask = new Map<string, (typeof tasks)[number]>()
    for (const t of tasks) if (!latestTask.has(t.projectId)) latestTask.set(t.projectId, t)
    const qcMap = new Map(qcUsers.map((u) => [u.id, u]))

    const sameDay = (a: Date, b: Date) => startOfVnDay(a).getTime() === startOfVnDay(b).getTime()

    const appointments = projects.map((p) => {
      const at = p.surveyScheduledAt as Date
      const opensAt = startOfVnDay(at)
      const task = latestTask.get(p.id) ?? null
      return {
        projectId: p.id,
        projectCode: p.code,
        projectName: p.name,
        projectStatus: p.status,
        client: { name: p.clientName, phone: p.clientPhone, address: p.clientAddress },
        surveyScheduledAt: at,
        surveyEndsAt: new Date(at.getTime() + cfg.surveySlotLockMinutes * MINUTE_MS),
        lockMinutes: cfg.surveySlotLockMinutes,
        expectedDeliveryAt: p.expectedDeliveryAt,
        isToday: sameDay(at, now),
        /** Từ thời điểm này công trình + task khảo sát tự hiện ở danh sách việc của thợ đo */
        taskOpensAt: opensAt,
        taskVisibleToSurveyor: now.getTime() >= opensAt.getTime(),
        /** true = chưa có người đo (trùng lịch), chủ xưởng cần chỉnh giờ hoặc giao tay */
        needsAttention: p.surveyorConflict,
        surveyor: p.assignedTo,
        qc: p.surveyQcId ? (qcMap.get(p.surveyQcId) ?? null) : null,
        task: task && {
          status: task.status,
          startedAt: task.startedAt,
          plannedStartAt: task.plannedStartAt,
          dueAt: task.dueAt,
        },
      }
    })

    return { total: appointments.length, today: appointments.filter((a) => a.isToday).length, appointments }
  }

  // ---------------------------------------------------------------------------
  // TỰ ĐỘNG PHÂN CÔNG THỢ ĐO + QC CHO 1 DỰ ÁN (ghi DB)
  // Dùng khi: tạo dự án có surveyScheduledAt, sửa surveyScheduledAt, hoặc bấm "Phân công lại tự động"
  // ---------------------------------------------------------------------------
  async autoAssign(projectId: string, actorId: string) {
    let result: {
      project: Prisma.ProjectGetPayload<{
        include: { assignedTo: { select: { id: true; fullName: true; phone: true; role: true } } }
      }>
      plan: SurveySlotPlan
      projectCode: string
      previousSurveyorId: string | null
      previousQcId: string | null
    }

    try {
      result = await this.prisma.$transaction(
        async (tx) => {
          const project = await tx.project.findUnique({
            where: { id: projectId },
            select: {
              id: true,
              code: true,
              status: true,
              surveyScheduledAt: true,
              installScheduledAt: true,
              expectedDeliveryAt: true,
              assignedToId: true,
              surveyQcId: true,
            },
          })
          if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')

          if (project.status !== ProjectStatus.PENDING && project.status !== ProjectStatus.SURVEYING) {
            throw new BadRequestException(
              `Chỉ tự động phân công thợ đo khi dự án chưa chốt báo giá (PENDING / SURVEYING), hiện tại: ${project.status}.`,
            )
          }
          if (!project.surveyScheduledAt) {
            throw new BadRequestException('Dự án chưa có ngày giờ hẹn đo (surveyScheduledAt).')
          }
          const surveyAt = project.surveyScheduledAt
          if (surveyAt.getTime() < Date.now() - START_TOLERANCE_MS) {
            throw new BadRequestException(
              `Giờ hẹn đo ${fmtVn(surveyAt)} đã ở quá khứ, hãy đổi giờ hẹn đo trước khi phân công lại.`,
            )
          }

          // Chỉ tự xếp lại khi thợ chưa bắt đầu; nếu đã làm thì chủ xưởng đổi tay qua assign-surveyor
          const latest = await tx.task.findFirst({
            where: { projectId, taskType: TaskType.SURVEY },
            orderBy: { assignedAt: 'desc' },
          })
          if (latest && !(latest.status === TaskStatus.TODO && latest.startedAt === null)) {
            throw new ConflictException(
              'Thợ đo đã bắt đầu hoặc đang làm lại khảo sát, không thể tự động xếp lại. Hãy đổi tay bằng PATCH /projects/{id}/assign-surveyor.',
            )
          }

          const plan = await this.planSlot(tx, surveyAt, {
            excludeProjectId: projectId,
            preferSurveyorId: project.assignedToId,
            preferQcId: project.surveyQcId,
            expectedDeliveryAt: project.expectedDeliveryAt,
            installScheduledAt: project.installScheduledAt,
          })

          const now = new Date()
          const dueAt = new Date(surveyAt.getTime() + plan.lockMinutes * MINUTE_MS)

          if (plan.surveyor) {
            if (latest) {
              const updated = await tx.task.updateMany({
                where: { id: latest.id, status: TaskStatus.TODO, startedAt: null },
                data: {
                  assignedToId: plan.surveyor.id,
                  assignedAt: now,
                  plannedStartAt: surveyAt,
                  dueAt,
                  overdueNotifiedAt: null,
                  startOverdueNotifiedAt: null,
                },
              })
              if (updated.count !== 1) throw new ConflictException('Task khảo sát vừa thay đổi, hãy tải lại.')
            } else {
              await tx.task.create({
                data: {
                  projectId,
                  assignedToId: plan.surveyor.id,
                  taskType: TaskType.SURVEY,
                  status: TaskStatus.TODO,
                  assignedAt: now,
                  plannedStartAt: surveyAt,
                  dueAt,
                },
              })
            }
          } else if (latest) {
            // Hết thợ rảnh ở giờ mới: bỏ task cũ chưa làm để không giữ lịch ảo
            await tx.task.delete({ where: { id: latest.id } })
          }

          const updatedProject = await tx.project.update({
            where: { id: projectId },
            data: {
              status: ProjectStatus.SURVEYING,
              assignedToId: plan.surveyor?.id ?? null,
              surveyQcId: plan.qc?.id ?? null,
              surveyorConflict: plan.surveyorConflict,
            },
            include: { assignedTo: { select: { id: true, fullName: true, phone: true, role: true } } },
          })

          await tx.auditLog.create({
            data: {
              userId: actorId,
              action: AUTO_ASSIGN_AUDIT_ACTION,
              targetEntity: 'Project',
              targetId: projectId,
              metaData: {
                projectCode: project.code,
                surveyAt: surveyAt.toISOString(),
                lockMinutes: plan.lockMinutes,
                previousSurveyorId: project.assignedToId,
                previousQcId: project.surveyQcId,
                surveyorId: plan.surveyor?.id ?? null,
                surveyorName: plan.surveyor?.fullName ?? null,
                qcId: plan.qc?.id ?? null,
                qcName: plan.qc?.fullName ?? null,
                surveyorConflict: plan.surveyorConflict,
                suggestedAt: plan.suggestedAt?.toISOString() ?? null,
                warnings: plan.warnings,
              },
            },
          })

          return {
            project: updatedProject,
            plan,
            projectCode: project.code,
            previousSurveyorId: project.assignedToId,
            previousQcId: project.surveyQcId,
          }
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      )
    } catch (error) {
      if (isSerializationFailure(error)) {
        throw new ConflictException('Lịch thợ đo vừa thay đổi, hãy thử lại.')
      }
      throw error
    }

    const { plan } = result
    if (plan.surveyor && plan.surveyor.id !== result.previousSurveyorId) {
      void this.notificationsService
        ?.notifyProjectAssigned({
          userId: plan.surveyor.id,
          role: UserRole.SURVEYOR,
          projectCode: result.projectCode,
          projectId,
        })
        .catch(() => undefined)
    }
    if (plan.qc && plan.qc.id !== result.previousQcId) {
      void this.notificationsService
        ?.notifyProjectAssigned({
          userId: plan.qc.id,
          role: UserRole.QC_INSPECTOR,
          projectCode: result.projectCode,
          projectId,
        })
        .catch(() => undefined)
    }

    return {
      message: plan.surveyorConflict
        ? 'Chưa có người đo (Trùng lịch): dự án đã chuyển SURVEYING, cần chỉnh giờ hoặc giao tay.'
        : `Đã tự động phân công thợ đo ${plan.surveyor?.fullName}${plan.qc ? ` cùng QC ${plan.qc.fullName}` : ' (đi một mình)'}.`,
      project: result.project,
      surveyor: plan.surveyor,
      qc: plan.qc,
      surveyorConflict: plan.surveyorConflict,
      suggestedAt: plan.suggestedAt,
      warnings: plan.warnings,
      // Để FE cho chủ xưởng đổi người ngay nếu có thợ / QC rảnh khác
      availableSurveyors: plan.availableSurveyors,
      availableQcs: plan.availableQcs,
      canEditSurveyor: plan.canEditSurveyor,
      canEditQc: plan.canEditQc,
    }
  }

  /** Thời gian khóa 1 ca đo hiện hành (dùng làm thời hạn mặc định khi giao tay) */
  async getSlotLockMinutes() {
    return (await this.config.get()).surveySlotLockMinutes
  }

  // ---------------------------------------------------------------------------
  // [MỚI] CHỦ XƯỞNG ĐỔI THỢ ĐO / QC CHO CA ĐO ĐÃ ĐẶT LỊCH (có chặn trùng ca)
  // ---------------------------------------------------------------------------
  async changeAssignee(projectId: string, dto: ChangeSurveyAssigneeDto, actorId: string) {
    if (dto.surveyorId === undefined && dto.surveyQcId === undefined) {
      throw new BadRequestException('Phải truyền surveyorId và/hoặc surveyQcId.')
    }

    const result = await this.prisma
      .$transaction(
        async (tx) => {
          const project = await tx.project.findUnique({
            where: { id: projectId },
            select: {
              id: true,
              code: true,
              status: true,
              surveyScheduledAt: true,
              assignedToId: true,
              surveyQcId: true,
            },
          })
          if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')
          if (project.status !== ProjectStatus.PENDING && project.status !== ProjectStatus.SURVEYING) {
            throw new BadRequestException(
              `Chỉ đổi người đo khi dự án PENDING / SURVEYING, hiện tại: ${project.status}.`,
            )
          }
          if (!project.surveyScheduledAt) {
            throw new BadRequestException('Dự án chưa có ngày giờ hẹn đo (surveyScheduledAt).')
          }
          const surveyAt = project.surveyScheduledAt
          if (surveyAt.getTime() < Date.now() - START_TOLERANCE_MS) {
            throw new BadRequestException(`Giờ hẹn đo ${fmtVn(surveyAt)} đã ở quá khứ, hãy đổi giờ hẹn đo trước.`)
          }

          const latest = await tx.task.findFirst({
            where: { projectId, taskType: TaskType.SURVEY },
            orderBy: { assignedAt: 'desc' },
          })
          if (latest && !(latest.status === TaskStatus.TODO && latest.startedAt === null)) {
            throw new ConflictException('Thợ đo đã bắt đầu khảo sát, không thể đổi người.')
          }

          // Tính lại ca: bỏ qua chính dự án này, nên thợ / QC hiện tại cũng nằm trong danh sách rảnh
          const plan = await this.planSlot(tx, surveyAt, {
            excludeProjectId: projectId,
            preferSurveyorId: project.assignedToId,
            preferQcId: project.surveyQcId,
          })

          const nextSurveyorId = dto.surveyorId ?? project.assignedToId
          if (!nextSurveyorId) {
            throw new BadRequestException('Dự án chưa có thợ đo, hãy truyền surveyorId.')
          }
          const surveyor = plan.availableSurveyors.find((s) => s.id === nextSurveyorId)
          if (!surveyor) {
            throw new ConflictException(
              `Thợ đo không rảnh ca ${fmtVn(surveyAt)} (đang có ca đo khác trong ±${plan.lockMinutes} phút) hoặc không hoạt động. ` +
                'Hãy chọn trong availableSurveyors của GET /survey-assignment/preview.',
            )
          }

          let nextQcId = project.surveyQcId
          if (dto.surveyQcId !== undefined) {
            if (dto.surveyQcId === null) {
              nextQcId = null
            } else if (
              dto.surveyQcId === project.surveyQcId ||
              plan.availableQcs.some((q) => q.id === dto.surveyQcId)
            ) {
              nextQcId = dto.surveyQcId
            } else {
              throw new ConflictException(
                `QC không rảnh ca ${fmtVn(surveyAt)} (đang đi ca đo khác, phải giữ ở xưởng hoặc không hoạt động). ` +
                  'Hãy chọn trong availableQcs.',
              )
            }
          }

          const now = new Date()
          const dueAt = new Date(surveyAt.getTime() + plan.lockMinutes * MINUTE_MS)
          if (latest) {
            const updated = await tx.task.updateMany({
              where: { id: latest.id, status: TaskStatus.TODO, startedAt: null },
              data: {
                assignedToId: surveyor.id,
                assignedAt: now,
                plannedStartAt: surveyAt,
                dueAt,
                overdueNotifiedAt: null,
                startOverdueNotifiedAt: null,
              },
            })
            if (updated.count !== 1) throw new ConflictException('Task khảo sát vừa thay đổi, hãy tải lại.')
          } else {
            await tx.task.create({
              data: {
                projectId,
                assignedToId: surveyor.id,
                taskType: TaskType.SURVEY,
                status: TaskStatus.TODO,
                assignedAt: now,
                plannedStartAt: surveyAt,
                dueAt,
              },
            })
          }

          const updatedProject = await tx.project.update({
            where: { id: projectId },
            data: {
              status: ProjectStatus.SURVEYING,
              assignedToId: surveyor.id,
              surveyQcId: nextQcId,
              surveyorConflict: false,
            },
            include: { assignedTo: { select: { id: true, fullName: true, phone: true, role: true } } },
          })

          await tx.auditLog.create({
            data: {
              userId: actorId,
              action: 'CHANGE_SURVEY_ASSIGNEE',
              targetEntity: 'Project',
              targetId: projectId,
              metaData: {
                projectCode: project.code,
                surveyAt: surveyAt.toISOString(),
                previousSurveyorId: project.assignedToId,
                surveyorId: surveyor.id,
                previousQcId: project.surveyQcId,
                qcId: nextQcId,
              },
            },
          })

          return { project: updatedProject, plan, surveyor, nextQcId, prev: project }
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      )
      .catch((error: unknown) => {
        if (isSerializationFailure(error)) {
          throw new ConflictException('Lịch thợ đo vừa thay đổi, hãy thử lại.')
        }
        throw error
      })

    if (result.surveyor.id !== result.prev.assignedToId) {
      void this.notificationsService
        ?.notifyProjectAssigned({
          userId: result.surveyor.id,
          role: UserRole.SURVEYOR,
          projectCode: result.prev.code,
          projectId,
        })
        .catch(() => undefined)
    }
    if (result.nextQcId && result.nextQcId !== result.prev.surveyQcId) {
      void this.notificationsService
        ?.notifyProjectAssigned({
          userId: result.nextQcId,
          role: UserRole.QC_INSPECTOR,
          projectCode: result.prev.code,
          projectId,
        })
        .catch(() => undefined)
    }

    return {
      message: `Đã đổi thợ đo thành ${result.surveyor.fullName} cho ca ${fmtVn(result.plan.surveyAt)}.`,
      project: result.project,
      surveyor: { id: result.surveyor.id, fullName: result.surveyor.fullName },
      surveyQcId: result.nextQcId,
      availableSurveyors: result.plan.availableSurveyors,
      availableQcs: result.plan.availableQcs,
    }
  }
}
