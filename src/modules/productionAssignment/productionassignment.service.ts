/* eslint-disable @typescript-eslint/no-unused-vars */
/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion */
/**
- production-assignment.service.ts - PHÂN CÔNG TỰ ĐỘNG KHI ĐI SẢN XUẤT
 *
- Gọi ở 3 chỗ:
-   1. ProjectsService.confirmProduction:
-        - buildConfirmationData()  (trước transaction): tính hạn chót xưởng, ĐƠN GẤP, snapshot cấu hình
-        - runSafely()              (sau transaction)  : tự giao thợ cắt + QC + thợ lắp khung
-   2. POST /production-assignment/projects/:id/run (chủ xưởng chạy lại / dryRun)
-   3. topUpAll() / topUpProject(): BÙ phần còn thiếu của sản xuất.
-        - Monitor gọi mỗi 10 phút
-        - Luồng thi công gọi khi chủ xưởng nhập giờ thi công HÔM NAY, hoặc khi nhường thợ cho lịch hẹn khách
 *
- KHÔNG CHIA CHẶNG: thợ cắt và thợ lắp khung cùng nhận khung [from, deadline].
- Tỷ lệ 60/40 trong cấu hình chỉ dùng để ước tính hạn chót xưởng và cảnh báo.
 *
- NGUYÊN TẮC: sản xuất KHÔNG có lịch hẹn với khách, chia việc theo người đang ít việc nhất (load).
 *
- Hạn chót hiệu lực = min(hạn chót xưởng, giờ thi công).
 */
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common'
import { Prisma, ProjectStatus, QcItemStatus, TaskStatus, TaskType, UserRole } from '@prisma/client'
import { PrismaService } from '../../database/prisma.service'
import { assertScheduleChain, fmtVn, rangesOverlap, taskStart } from '../door-assignments/door-assignment-schedule.util'
import { ACTIVE_TASK_STATUSES, startOfVnDay } from '../door-assignments/door-task.constants'
import { DoorAssignmentsService } from '../door-assignments/door-assignments.service'
import { AssignDoorsDto } from '../door-assignments/dto/assign-doors.dto'
import { NotificationsService } from '../notifications/notifications.service'
import { NotificationType } from '../notifications/schemas/notification.schema'
import { AssignFabricatorDto } from '../projects/dto/assign-fabricator.dto'
import { ChangeProductionAssigneesDto } from './dto/change-production-assignees.dto'
import { ProjectsService } from '../projects/projects.service'
import {
  WorkerCandidate,
  getAssignWindow,
  isStaleUnstartedTask,
  pickLeastBusy,
  planFrameAssignmentsFlat,
  splitProductionMinutes,
} from './production-assignment.planner'
import { hhmmToMinutes, workingMinutesBetween } from './working-time.util'
import { AutoAssignmentConfigService } from '../system-config/autoassignmentconfig.service'
import { AutoAssignmentConfigValues } from '../system-config/auto-assignment-config.defaults'
import { evaluateOrder } from '../system-config/auto-assignment.calculator'

const MINUTE_MS = 60_000
const MAX_DURATION_MINUTES = 43_200 // trần của AssignmentDurationDto

/** Thử lại khi đụng Serializable / xung đột ghi đồng thời */
async function retryOnConflict<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn()
    } catch (e) {
      if (i >= tries - 1 || !(e instanceof ConflictException)) throw e
      await new Promise((r) => setTimeout(r, 300 * (i + 1)))
    }
  }
}

export interface StepResult {
  step: 'CUTTER' | 'QC' | 'FRAME'
  status: 'ASSIGNED' | 'PLANNED' | 'SKIPPED' | 'UNASSIGNED'
  message: string
  detail?: Record<string, unknown>
  /** ISO. Giờ sớm nhất có thợ rảnh khi chưa giao được (FE hiện "sớm nhất lúc ...") */
  suggestedAt?: string | null
}
export interface ConfirmationInput {
  confirmedAt: Date
  handoverAt: Date
  hasFixedInstallTime: boolean
  installScheduledAt: Date | null
  surveyScheduledAt: Date | null
  createdAt: Date
  doorCount: number
}

export interface RunOptions {
  /** true = chạy ngầm (monitor / bù): không báo lỗi cho chủ xưởng, không ghi audit nếu chẳng giao thêm được ai */
  quiet?: boolean
}

export type SuggestionSource = 'CURRENT' | 'SUGGESTED' | 'UNASSIGNED'

export interface ProductionPerson {
  id: string
  fullName: string
}

export interface ProductionCandidate extends ProductionPerson {
  activeTasks: number
}

/** Người dự kiến cho cả khâu sản xuất (dùng cho preview-confirm) */
export interface ProductionSuggestion {
  cutter: {
    person: ProductionPerson | null
    source: SuggestionSource
    canEdit: boolean
    candidates: ProductionCandidate[]
    reason: string | null
  }
  qc: {
    person: ProductionPerson | null
    source: SuggestionSource
    canEdit: boolean
    candidates: (ProductionPerson & { activeProjects: number })[]
    reason: string | null
  }
  doors: {
    doorId: string
    doorCode: string
    installer: ProductionPerson | null
    source: SuggestionSource
    canEdit: boolean
    candidates: ProductionCandidate[] | null
    reason: string | null
  }[]
  mode: 'SINGLE' | 'SPLIT' | null
  warnings: string[]
}

@Injectable()
export class ProductionAssignmentService {
  private readonly logger = new Logger(ProductionAssignmentService.name)
  /** Khóa chung: monitor, trigger QC và đổi cấu hình cùng gọi topUpAll nên không được chạy chồng */
  private topUpRunning = false
  /** Có yêu cầu bù đến lúc đang chạy: chạy lại ngay sau lượt hiện tại, không bỏ lượt */
  private topUpQueued = false
  /** Khóa theo dự án: không cho 2 lượt bù cùng 1 dự án chạy chồng nhau */
  private projectLocks = new Map<string, Promise<unknown>>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: AutoAssignmentConfigService,
    private readonly doorAssignments: DoorAssignmentsService,
    @Inject(forwardRef(() => ProjectsService))
    private readonly projectsService: ProjectsService,
    @Optional()
    @Inject(forwardRef(() => NotificationsService))
    private readonly notificationsService?: NotificationsService,
  ) {}

  // ===========================================================================
  // 1. TRƯỚC KHI CHỐT: hạn chót xưởng, ĐƠN GẤP, snapshot cấu hình (lưu cứng vào dự án, không hồi tố)
  // ===========================================================================
  async buildConfirmationData(input: ConfirmationInput) {
    const { confirmedAt, handoverAt, hasFixedInstallTime, installScheduledAt } = input

    if (handoverAt.getTime() <= confirmedAt.getTime()) {
      throw new BadRequestException('Ngày giờ hẹn bàn giao phải lớn hơn thời điểm chốt sản xuất.')
    }

    let fixedInstallAt: Date | null = null
    if (hasFixedInstallTime) {
      if (!installScheduledAt) {
        throw new BadRequestException('Công trình có giờ lắp đặt cố định nhưng chưa nhập ngày hẹn thi công.')
      }
      if (
        installScheduledAt.getTime() <= confirmedAt.getTime() ||
        installScheduledAt.getTime() >= handoverAt.getTime()
      ) {
        throw new BadRequestException(
          `Giờ lắp đặt cố định (${fmtVn(installScheduledAt)}) phải sau hiện tại và trước ngày bàn giao (${fmtVn(handoverAt)}).`,
        )
      }
      fixedInstallAt = installScheduledAt
    }

    const snapshot = await this.configService.getSnapshot()
    const evaluation = evaluateOrder({ confirmedAt, handoverAt, fixedInstallAt, doorCount: input.doorCount }, snapshot)

    // Không có giờ lắp cố định: mốc thi công = hạn chót xưởng (theo tỷ lệ cấu hình) để các mốc khớp nhau
    assertScheduleChain({
      createdAt: input.createdAt,
      surveyScheduledAt: input.surveyScheduledAt,
      installScheduledAt: fixedInstallAt,
      expectedDeliveryAt: handoverAt,
    })

    return {
      projectData: {
        manufacturingDeadline: evaluation.manufacturingDeadline,
        isUrgent: evaluation.isUrgent,
        autoAssignmentConfigSnapshot: snapshot as unknown as Prisma.InputJsonValue,
      },
      evaluation: {
        scale: evaluation.scale,
        isUrgent: evaluation.isUrgent,
        urgentReasons: evaluation.urgentReasons,
        totalHours: evaluation.totalHours,
        manufacturingHours: evaluation.manufacturingHours,
        installationHours: evaluation.installationHours,
        usedFixedInstall: evaluation.usedFixedInstall,
      },
    }
  }

  /**
   * [PREVIEW] Xem trước cảnh báo TRƯỚC khi chủ xưởng bấm chốt sản xuất. KHÔNG ghi DB.
   * Dùng đúng các hàm của lúc chốt thật: evaluateOrder, getAssignWindow, buildShiftNotice.
   */
  async previewConfirmation(projectId: string, now = new Date()) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        code: true,
        status: true,
        expectedDeliveryAt: true,
        installScheduledAt: true,
        hasFixedInstallTime: true,
        manufacturingDeadline: true,
        surveyQcId: true,
        productionQcId: true,
        doors: { select: { id: true, code: true, frameQcStatus: true }, orderBy: { code: 'asc' } },
        _count: { select: { doors: true } },
      },
    })
    if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    if (project.status !== ProjectStatus.QUOTED && project.status !== ProjectStatus.MANUFACTURING) {
      throw new BadRequestException(`Chỉ xem trước khi dự án ở QUOTED / MANUFACTURING (hiện tại: ${project.status}).`)
    }

    const cfg = await this.configService.get()
    const errors: string[] = []
    const warnings: string[] = []
    const base = {
      projectId: project.id,
      projectCode: project.code,
      projectStatus: project.status,
      checkedAt: now,
    }

    const handoverAt = project.expectedDeliveryAt
    if (!handoverAt) {
      errors.push('Dự án chưa có ngày giờ hẹn bàn giao (expectedDeliveryAt).')
    } else if (handoverAt.getTime() <= now.getTime()) {
      errors.push(`Ngày giờ hẹn bàn giao (${fmtVn(handoverAt)}) phải lớn hơn thời điểm hiện tại.`)
    }

    let fixedInstallAt: Date | null = null
    if (project.hasFixedInstallTime) {
      const at = project.installScheduledAt
      if (!at) {
        errors.push('Công trình có giờ lắp đặt cố định nhưng chưa nhập ngày hẹn thi công.')
      } else if (at.getTime() <= now.getTime() || (handoverAt && at.getTime() >= handoverAt.getTime())) {
        errors.push(`Giờ lắp đặt cố định (${fmtVn(at)}) phải sau hiện tại và trước ngày bàn giao.`)
      } else {
        fixedInstallAt = at
      }
    }

    if (errors.length > 0 || !handoverAt) {
      return {
        ...base,
        canConfirm: false,
        errors,
        warnings,
        shiftNotice: null,
        plan: null,
        evaluation: null,
        suggestion: null as ProductionSuggestion | null,
      }
    }

    const doorCount = project._count.doors
    const evaluation = evaluateOrder({ confirmedAt: now, handoverAt, fixedInstallAt, doorCount }, cfg)

    // Đã chốt rồi (MANUFACTURING) thì dùng hạn đã lưu; chưa chốt thì tính như lúc bấm chốt bây giờ
    const factoryDeadline =
      project.status === ProjectStatus.MANUFACTURING && project.manufacturingDeadline
        ? project.manufacturingDeadline
        : evaluation.manufacturingDeadline
    const usesInstallLimit =
      !!project.installScheduledAt && project.installScheduledAt.getTime() < factoryDeadline.getTime()
    const deadline = usesInstallLimit ? (project.installScheduledAt as Date) : factoryDeadline

    const win = getAssignWindow(now, deadline, cfg.workDayStart, cfg.workDayEnd)
    let shiftNotice: ReturnType<ProductionAssignmentService['buildShiftNotice']> = null
    let workingMinutes = 0
    let split: ReturnType<typeof splitProductionMinutes> | null = null

    if (!win) {
      warnings.push(
        `Hạn chót ${fmtVn(deadline)}${usesInstallLimit ? ' (đã lấy theo giờ thi công)' : ''} đã qua hoặc còn dưới 2 phút: hệ thống sẽ không tự giao được thợ, phải giao tay.`,
      )
    } else {
      shiftNotice = this.buildShiftNotice(now, win.start, cfg)
      if (shiftNotice) warnings.push(`Lưu ý ca làm việc: ${shiftNotice.message}`)

      // Quỹ giờ LÀM VIỆC thật (chỉ tính trong ${workDayStart}-${workDayEnd}), không phải giờ lịch
      workingMinutes = workingMinutesBetween(win.start, deadline, cfg)
      const standardMinutes = Math.round(evaluation.standardManufacturingHours * 60)
      if (workingMinutes < standardMinutes) {
        warnings.push(
          `Quỹ giờ làm việc thật cho xưởng là ${Math.round(workingMinutes / 6) / 10}h (trong ca ${cfg.workDayStart} - ${cfg.workDayEnd}), ` +
            `thấp hơn mức chuẩn ${evaluation.standardManufacturingHours}h của đơn ${evaluation.scale}.`,
        )
      }
      split = splitProductionMinutes(doorCount, cfg, workingMinutes)
      if (split.perDoorMinutes < 15) {
        warnings.push(`Mỗi bộ cửa chỉ còn khoảng ${split.perDoorMinutes} phút làm việc để lắp khung, quá ít.`)
      }
    }

    // Người dự kiến (đúng thuật toán của run() lúc chốt thật) để chủ xưởng xem và sửa trước khi chốt
    let suggestion: ProductionSuggestion | null = null
    if (win) suggestion = await this.suggestAssignments(project, win.start, deadline, now)

    if (evaluation.isUrgent) {
      warnings.push(...evaluation.urgentReasons, 'Đơn sẽ được gắn cờ ĐƠN GẤP.')
    }

    return {
      ...base,
      canConfirm: true,
      errors,
      warnings,
      shiftNotice,
      suggestion,
      plan: win
        ? {
            start: win.start,
            startText: fmtVn(win.start),
            factoryDeadline,
            effectiveDeadline: deadline,
            effectiveDeadlineText: fmtVn(deadline),
            usesInstallLimit,
            workingHoursAvailable: Math.round(workingMinutes / 6) / 10,
            cutMinutes: split?.cutMinutes ?? null,
            perDoorMinutes: split?.perDoorMinutes ?? null,
          }
        : null,
      evaluation: {
        scale: evaluation.scale,
        isUrgent: evaluation.isUrgent,
        urgentReasons: evaluation.urgentReasons,
        totalHours: evaluation.totalHours,
        manufacturingHours: evaluation.manufacturingHours,
        installationHours: evaluation.installationHours,
        standardManufacturingHours: evaluation.standardManufacturingHours,
        usedFixedInstall: evaluation.usedFixedInstall,
      },
    }
  }

  // ===========================================================================
  // 2. SAU KHI CHỐT: tự giao thợ cắt + QC + thợ lắp khung
  // ===========================================================================

  /** Dùng ngay sau confirmProduction: lỗi gì cũng không làm hỏng việc chốt, chỉ trả về trong response */
  async runSafely(projectId: string, ownerId: string) {
    try {
      return await this.run(projectId, ownerId, false)
    } catch (error) {
      return {
        success: false as const,
        error: error instanceof Error ? error.message : 'Không thể tự động phân công sản xuất.',
      }
    }
  }

  async run(projectId: string, ownerId: string, dryRun = false, opts: RunOptions = {}) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        code: true,
        status: true,
        manufacturingDeadline: true,
        installScheduledAt: true,
        surveyQcId: true,
        productionQcId: true,
        doors: { select: { id: true, code: true, frameQcStatus: true }, orderBy: { code: 'asc' } },
      },
    })
    if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    if (project.status !== ProjectStatus.MANUFACTURING) {
      throw new BadRequestException(`Chỉ tự phân công khi dự án ở MANUFACTURING (hiện tại: ${project.status}).`)
    }
    if (!project.manufacturingDeadline) {
      throw new BadRequestException('Dự án chưa có hạn chót xưởng (manufacturingDeadline), hãy giao tay.')
    }

    const now = new Date()
    const factoryDeadline = project.manufacturingDeadline
    // Trần = min(hạn chót xưởng, giờ thi công)
    const usesInstallLimit =
      !!project.installScheduledAt && project.installScheduledAt.getTime() < factoryDeadline.getTime()
    const deadline = usesInstallLimit ? (project.installScheduledAt as Date) : factoryDeadline
    if (deadline.getTime() - now.getTime() < 2 * MINUTE_MS) {
      throw new BadRequestException(
        `Hạn chót ${fmtVn(deadline)}${usesInstallLimit ? ' (đã lấy theo giờ thi công)' : ''} đã qua hoặc quá sát, hãy giao tay.`,
      )
    }

    const cfg = await this.configService.get()
    // Dùng chung getAssignWindow với diagnoseProduction để hai nơi luôn ra cùng khung giờ (theo giờ làm trong DB)
    const win = getAssignWindow(now, deadline, cfg.workDayStart, cfg.workDayEnd)
    if (!win) {
      throw new BadRequestException(
        `Hạn chót ${fmtVn(deadline)}${usesInstallLimit ? ' (đã lấy theo giờ thi công)' : ''} đã qua hoặc quá sát ` +
          `(ca ${cfg.workDayStart} - ${cfg.workDayEnd}), hãy giao tay.`,
      )
    }
    const from = win.start
    const shiftNotice = this.buildShiftNotice(now, from, cfg)
    const windowText = `${fmtVn(from)} - ${fmtVn(deadline)}`
    // Sản xuất không chia giờ từng khâu: mọi task cùng khung [from, deadline]
    const rawMinutes = (s: Date, e: Date) =>
      Math.min(MAX_DURATION_MINUTES, Math.max(1, Math.floor((e.getTime() - s.getTime()) / MINUTE_MS)))
    const steps: StepResult[] = []

    // ---------------- Thợ cắt: chọn người ít việc nhất, không xét trùng giờ ----------------
    const cutTask = await this.prisma.task.findFirst({
      where: { projectId, taskType: TaskType.CUT_ALUMINUM },
      orderBy: { assignedAt: 'desc' },
      select: { id: true },
    })
    if (cutTask) {
      steps.push({ step: 'CUTTER', status: 'SKIPPED', message: 'Dự án đã có thợ cắt, giữ nguyên.' })
    } else {
      const fabricators = await this.loadCandidates(UserRole.WORKSHOP_FABRICATOR)
      const picked = pickLeastBusy(fabricators, from, deadline)
      if (!picked) {
        steps.push({
          step: 'CUTTER',
          status: 'UNASSIGNED',
          message: 'Chưa có tài khoản thợ cắt nào đang hoạt động.',
        })
      } else if (dryRun) {
        steps.push({
          step: 'CUTTER',
          status: 'PLANNED',
          message: `Sẽ giao thợ cắt ${picked.fullName} (hạn ${fmtVn(deadline)}).`,
          detail: { fabricatorId: picked.id },
        })
      } else {
        try {
          const dto = {
            fabricatorId: picked.id,
            durationMinutes: rawMinutes(from, deadline),
            plannedStartAt: from.toISOString(),
          } as AssignFabricatorDto
          await this.projectsService.assignFabricator(projectId, dto, ownerId)
          steps.push({
            step: 'CUTTER',
            status: 'ASSIGNED',
            message: `Đã giao thợ cắt ${picked.fullName} (hạn ${fmtVn(deadline)}).`,
            detail: { fabricatorId: picked.id },
          })
        } catch (error) {
          steps.push({ step: 'CUTTER', status: 'UNASSIGNED', message: this.errorText(error) })
        }
      }
    }

    // ---------------- QC ----------------
    steps.push(await this.assignQc(project, dryRun))

    // ---------------- Thợ lắp khung: mọi bộ cùng khung [from, deadline], chia theo người ít việc nhất ----------------
    const existingFrameTasks = await this.prisma.task.findMany({
      where: { projectId, taskType: TaskType.FRAME_ASSEMBLY, doorId: { not: null } },
      select: { doorId: true, status: true, startedAt: true, dueAt: true },
    })
    const hasTask = new Set(existingFrameTasks.filter((t) => !isStaleUnstartedTask(t, now)).map((t) => t.doorId))
    const doorsToAssign = project.doors.filter((d) => d.frameQcStatus !== QcItemStatus.PASSED && !hasTask.has(d.id))

    if (doorsToAssign.length === 0) {
      steps.push({ step: 'FRAME', status: 'SKIPPED', message: 'Mọi bộ cửa đã có thợ lắp khung.' })
    } else {
      const allInstallers = await this.loadCandidates(UserRole.ON_SITE_INSTALLER)
      const { free: installers, blocked } = await this.splitCustomerBusy(allInstallers, from, deadline)
      const result = planFrameAssignmentsFlat(
        installers,
        doorsToAssign.map((d) => ({ id: d.id, code: d.code })),
        from,
        deadline,
      )
      const unassignedCodes = result.unassigned.map((u) => u.doorCode)

      if (result.assignments.length === 0) {
        steps.push({
          step: 'FRAME',
          status: 'UNASSIGNED',
          message:
            allInstallers.length === 0
              ? 'Chưa có tài khoản thợ lắp nào đang hoạt động.'
              : installers.length === 0 && blocked.length > 0
                ? `Mọi thợ lắp (${blocked.map((b) => b.fullName).join(', ')}) đang có lịch hẹn gặp khách trùng khung ${windowText}. Hãy giao tay hoặc dời lịch.`
                : `Không xếp được thợ lắp khung cho các bộ ${unassignedCodes.join(', ')} trong khung ${windowText}.`,
        })
      } else if (dryRun) {
        steps.push({
          step: 'FRAME',
          status: 'PLANNED',
          message: this.frameMessage(result.mode, result.assignments, unassignedCodes, true),
          detail: {
            mode: result.mode,
            assignments: result.assignments.map((a) => ({
              doorCode: a.doorCode,
              workerName: a.workerName,
              start: a.start.toISOString(),
              end: a.end.toISOString(),
            })),
          },
        })
      } else {
        try {
          const dto = {
            assignments: result.assignments.map((a) => ({
              doorId: a.doorId,
              installerId: a.workerId,
              durationMinutes: rawMinutes(a.start, a.end),
              plannedStartAt: a.start.toISOString(),
            })),
          } as AssignDoorsDto
          await retryOnConflict(() => this.doorAssignments.assign(projectId, 'FRAME', dto, ownerId))
          steps.push({
            step: 'FRAME',
            status: unassignedCodes.length > 0 ? 'UNASSIGNED' : 'ASSIGNED',
            message: this.frameMessage(result.mode, result.assignments, unassignedCodes, false),
            detail: { mode: result.mode, unassignedDoors: unassignedCodes },
          })
        } catch (error) {
          steps.push({ step: 'FRAME', status: 'UNASSIGNED', message: this.errorText(error) })
        }
      }
    }

    const success = steps.every((s) => s.status !== 'UNASSIGNED')
    const report = {
      success,
      dryRun,
      plan: {
        start: from.toISOString(),
        end: deadline.toISOString(),
        manufacturingDeadline: factoryDeadline.toISOString(),
        effectiveDeadline: deadline.toISOString(),
      },
      shiftNotice,
      steps,
    }

    if (!dryRun) await this.persistAndNotify(project, ownerId, report, success, opts.quiet ?? false)
    // Chỉ báo khi chủ xưởng chủ động chốt / chạy tay, không báo khi chạy ngầm (monitor, bù)
    if (!dryRun && !opts.quiet && shiftNotice) {
      void this.notificationsService
        ?.sendToRoles([UserRole.SHOP_OWNER], {
          title:
            shiftNotice.kind === 'OUTSIDE_HOURS' ? 'Chốt sản xuất ngoài giờ làm việc' : 'Sắp hết ca khi chốt sản xuất',
          content: `Dự án ${project.code}: ${shiftNotice.message}`,
          type: NotificationType.TASK_OVERDUE,
          referenceType: 'Project',
          referenceId: project.id,
          metadata: { kind: `SHIFT_${shiftNotice.kind}`, projectId: project.id, projectCode: project.code },
        })
        .catch(() => undefined)
    }
    return report
  }

  /**
- Chốt sản xuất ngoài giờ làm, hoặc trong shiftEndWarningMinutes (config). trước giờ hết ca:
- trả lời để chủ xưởng biết việc xưởng bắt đầu lúc nào. Trong ca và còn dư thời gian thì null.
   */
  private buildShiftNotice(now: Date, from: Date, cfg: AutoAssignmentConfigValues) {
    const dayStart = startOfVnDay(now).getTime()
    const shiftStart = dayStart + hhmmToMinutes(cfg.workDayStart) * MINUTE_MS
    const shiftEnd = dayStart + hhmmToMinutes(cfg.workDayEnd) * MINUTE_MS
    const t = now.getTime()
    const startText = fmtVn(from)

    if (t < shiftStart || t >= shiftEnd) {
      return {
        kind: 'OUTSIDE_HOURS' as const,
        shiftEndsAt: new Date(shiftEnd).toISOString(),
        startsAt: from.toISOString(),
        message: `chốt lúc ngoài giờ làm việc (${cfg.workDayStart} - ${cfg.workDayEnd}), việc xưởng bắt đầu từ ${startText}.`,
      }
    }
    const remainingMinutes = Math.floor((shiftEnd - t) / MINUTE_MS)
    if (cfg.shiftEndWarningMinutes > 0 && remainingMinutes <= cfg.shiftEndWarningMinutes) {
      return {
        kind: 'NEAR_SHIFT_END' as const,
        shiftEndsAt: new Date(shiftEnd).toISOString(),
        startsAt: from.toISOString(),
        message: `chốt khi chỉ còn ${remainingMinutes} phút tới hết ca (${cfg.workDayEnd}), phần lớn việc sẽ làm từ ca kế tiếp.`,
      }
    }
    return null
  }

  // ===========================================================================
  // 3. BÙ PHẦN CÒN THIẾU CỦA SẢN XUẤT
  // ===========================================================================

  /** Dự án còn thiếu thợ cắt / QC / thợ lắp khung cho bộ cửa nào chưa? */
  private async needsTopUp(projectId: string): Promise<boolean> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        status: true,
        manufacturingDeadline: true,
        productionQcId: true,
        doors: { select: { id: true, frameQcStatus: true } },
      },
    })
    if (!project || project.status !== ProjectStatus.MANUFACTURING || !project.manufacturingDeadline) return false

    const [cutTasks, frameTasks] = await Promise.all([
      this.prisma.task.count({ where: { projectId, taskType: TaskType.CUT_ALUMINUM } }),
      this.prisma.task.findMany({
        where: { projectId, taskType: TaskType.FRAME_ASSEMBLY, doorId: { not: null } },
        select: { doorId: true, status: true, startedAt: true, dueAt: true },
      }),
    ])
    const nowForStale = new Date()
    const hasFrame = new Set(frameTasks.filter((t) => !isStaleUnstartedTask(t, nowForStale)).map((t) => t.doorId))
    const missingFrame = project.doors.some((d) => d.frameQcStatus !== QcItemStatus.PASSED && !hasFrame.has(d.id))
    return cutTasks === 0 || missingFrame || !project.productionQcId
  }

  /** Ghi lý do bù thất bại vào report (FE hiện được) và báo chủ xưởng 1 lần khi lý do đổi */
  private async recordTopUpIssue(projectId: string, message: string) {
    const p = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { code: true, productionAssignmentReport: true },
    })
    if (!p) return
    const prev =
      p.productionAssignmentReport &&
      typeof p.productionAssignmentReport === 'object' &&
      !Array.isArray(p.productionAssignmentReport)
        ? (p.productionAssignmentReport as Record<string, unknown>)
        : {}
    await this.prisma.project.update({
      where: { id: projectId },
      data: {
        productionAssignmentReport: {
          ...prev,
          lastTopUpAt: new Date().toISOString(),
          lastTopUpError: message,
        } as unknown as Prisma.InputJsonValue,
      },
    })
    if (prev.lastTopUpError !== message) {
      void this.notificationsService
        ?.sendToRoles([UserRole.SHOP_OWNER], {
          title: 'Chưa bổ sung được thợ cho dự án đang sản xuất',
          content: `Dự án ${p.code}: ${message}`,
          type: NotificationType.TASK_OVERDUE,
          referenceType: 'Project',
          referenceId: projectId,
          metadata: { kind: 'AUTO_TOP_UP_FAILED', projectId, projectCode: p.code },
        })
        .catch(() => undefined)
    }
  }

  /** Khóa theo dự án: các lượt bù của cùng 1 dự án chạy lần lượt, không chồng nhau */
  private withProjectLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.projectLocks.get(id) ?? Promise.resolve()
    const next = prev.catch(() => undefined).then(fn)
    this.projectLocks.set(id, next)
    void next
      .finally(() => {
        if (this.projectLocks.get(id) === next) this.projectLocks.delete(id)
      })
      .catch(() => undefined)
    return next
  }

  /** Xóa cảnh báo bù lỗi cũ khi dự án đã đủ người */
  private async clearTopUpIssue(projectId: string) {
    const p = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { productionAssignmentReport: true },
    })
    const r = p?.productionAssignmentReport
    if (!r || typeof r !== 'object' || Array.isArray(r) || !('lastTopUpError' in r)) return
    const { lastTopUpError: _removed, ...rest } = r as Record<string, unknown>
    await this.prisma.project.update({
      where: { id: projectId },
      data: { productionAssignmentReport: rest as Prisma.InputJsonValue },
    })
  }

  /**
- Kiểm tra 1 dự án: đã phân công sản xuất đủ chưa? Chưa đủ thì giao bù cho thợ rảnh.
- Lỗi KHÔNG còn bị nuốt: ghi vào productionAssignmentReport.lastTopUpError và báo chủ xưởng.
   */
  topUpProject(projectId: string, ownerId: string) {
    return this.withProjectLock(projectId, () => this.topUpProjectInner(projectId, ownerId))
  }

  private async topUpProjectInner(projectId: string, ownerId: string) {
    if (!(await this.needsTopUp(projectId))) {
      await this.clearTopUpIssue(projectId)
      return { skipped: true as const, message: 'Sản xuất đã được phân công đủ, không cần xếp thêm.' }
    }
    try {
      const report = await this.run(projectId, ownerId, false, { quiet: true })
      if (!report.success) {
        const msg = report.steps
          .filter((s) => s.status === 'UNASSIGNED')
          .map((s) => `[${s.step}] ${s.message}`)
          .join(' | ')
        await this.recordTopUpIssue(projectId, msg)
      } else {
        await this.clearTopUpIssue(projectId)
      }
      return { skipped: false as const, report }
    } catch (error) {
      const msg = this.errorText(error)
      await this.recordTopUpIssue(projectId, msg)
      return { skipped: false as const, error: msg }
    }
  }

  /**
- Quét mọi dự án đang sản xuất, điền thợ rảnh vào chỗ còn thiếu.
- Gọi từ: monitor 10 phút, QC khung đạt, thợ báo ráp xong, markReadyToShip, đổi config, API chạy tay.
   */
  async topUpAll(_now = new Date()): Promise<{
    checked: number
    filled: number
    skipped: boolean
    queued?: boolean
    results: { projectCode: string; status: 'OK' | 'NOT_NEEDED' | 'FAILED'; message?: string }[]
  }> {
    if (this.topUpRunning) {
      this.topUpQueued = true
      return { checked: 0, filled: 0, skipped: true, queued: true, results: [] }
    }
    this.topUpRunning = true
    try {
      // Không lọc hạn chót ở đây: run() mới biết hạn hiệu lực = min(hạn xưởng, giờ thi công)
      const projects = await this.prisma.project.findMany({
        where: {
          status: ProjectStatus.MANUFACTURING,
          manufacturingDeadline: { not: null },
          productionConfirmedById: { not: null },
        },
        select: { id: true, code: true, productionConfirmedById: true },
      })
      let filled = 0
      const results: { projectCode: string; status: 'OK' | 'NOT_NEEDED' | 'FAILED'; message?: string }[] = []
      for (const p of projects) {
        if (!p.productionConfirmedById) continue
        const r = await this.topUpProject(p.id, p.productionConfirmedById)
        if (r.skipped) {
          results.push({ projectCode: p.code, status: 'NOT_NEEDED' })
          continue
        }
        if ('error' in r && r.error) {
          this.logger.warn(`Bù phân công dự án ${p.code} thất bại: ${r.error}`)
          results.push({ projectCode: p.code, status: 'FAILED', message: r.error })
          continue
        }
        if ('report' in r) {
          if (r.report.steps.some((s) => s.status === 'ASSIGNED')) filled += 1
          results.push({
            projectCode: p.code,
            status: r.report.success ? 'OK' : 'FAILED',
            message: r.report.success
              ? undefined
              : r.report.steps
                  .filter((s) => s.status === 'UNASSIGNED')
                  .map((s) => s.message)
                  .join(' | '),
          })
        }
      }
      return { checked: projects.length, filled, skipped: false, results }
    } finally {
      this.topUpRunning = false
      if (this.topUpQueued) {
        this.topUpQueued = false
        void this.topUpAll().catch((e: unknown) =>
          this.logger.error('Top-up chạy lại thất bại', e instanceof Error ? e.stack : ''),
        )
      }
    }
  }

  /** API chạy tay (controller gọi) */
  topUpAllNow() {
    return this.topUpAll()
  }

  /**
- Đổi giờ hành chính: việc xưởng CHƯA BẮT ĐẦU đang hẹn sang ca sau (do chốt ngoài giờ) mà giờ mới
- cho làm sớm hơn thì dời lên. Lắp khung: gỡ để topUpAll xếp lại. Thợ cắt: dời giờ, giữ người.
- Trả về số việc lắp khung đã gỡ.
   */
  async replanUnstarted(now = new Date()) {
    const cfg = await this.configService.get()
    const projects = await this.prisma.project.findMany({
      where: {
        status: ProjectStatus.MANUFACTURING,
        manufacturingDeadline: { not: null },
        productionConfirmedById: { not: null },
      },
      select: { id: true, manufacturingDeadline: true, installScheduledAt: true, productionConfirmedById: true },
    })
    let released = 0
    for (const p of projects) {
      if (!p.manufacturingDeadline || !p.productionConfirmedById) continue
      const deadline =
        p.installScheduledAt && p.installScheduledAt.getTime() < p.manufacturingDeadline.getTime()
          ? p.installScheduledAt
          : p.manufacturingDeadline
      const win = getAssignWindow(now, deadline, cfg.workDayStart, cfg.workDayEnd)
      if (!win) continue
      const later = { gt: new Date(win.start.getTime() + MINUTE_MS) }

      const frames = await this.prisma.task.deleteMany({
        where: {
          projectId: p.id,
          taskType: TaskType.FRAME_ASSEMBLY,
          doorId: { not: null },
          status: TaskStatus.TODO,
          startedAt: null,
          plannedStartAt: later,
        },
      })
      released += frames.count
      if (frames.count > 0) await this.doorAssignments.syncInstallers(p.id)

      const cut = await this.prisma.task.findFirst({
        where: {
          projectId: p.id,
          taskType: TaskType.CUT_ALUMINUM,
          status: TaskStatus.TODO,
          startedAt: null,
          plannedStartAt: later,
        },
        select: { assignedToId: true },
      })
      if (cut) {
        const minutes = Math.min(
          MAX_DURATION_MINUTES,
          Math.max(1, Math.floor((deadline.getTime() - win.start.getTime()) / MINUTE_MS)),
        )
        await this.projectsService
          .assignFabricator(
            p.id,
            {
              fabricatorId: cut.assignedToId,
              durationMinutes: minutes,
              plannedStartAt: win.start.toISOString(),
            } as AssignFabricatorDto,
            p.productionConfirmedById,
          )
          .catch(() => undefined)
      }
    }
    return released
  }

  // ===========================================================================
  // QC
  // ===========================================================================
  /** Chọn QC phụ trách sản xuất (KHÔNG ghi DB). Dùng chung cho preview, run() và suggestAssignments */
  private async chooseQc(project: { id: string; surveyQcId: string | null; productionQcId: string | null }): Promise<{
    qc?: ProductionPerson
    keep: boolean
    reason: string
    candidates: (ProductionPerson & { activeProjects: number })[]
  }> {
    const qcs = await this.prisma.user.findMany({
      where: { role: UserRole.QC_INSPECTOR, isActive: true },
      select: { id: true, fullName: true },
      orderBy: { fullName: 'asc' },
    })
    if (qcs.length === 0) {
      return { keep: false, reason: 'Không có tài khoản QC nào đang hoạt động.', candidates: [] }
    }

    const counts = await this.prisma.project.groupBy({
      by: ['productionQcId'],
      where: { status: ProjectStatus.MANUFACTURING, productionQcId: { in: qcs.map((q) => q.id) } },
      _count: { _all: true },
    })
    const load = new Map(counts.map((c) => [c.productionQcId, c._count._all]))
    const candidates = qcs
      .map((q) => ({ id: q.id, fullName: q.fullName, activeProjects: load.get(q.id) ?? 0 }))
      .sort((a, b) => a.activeProjects - b.activeProjects || a.fullName.localeCompare(b.fullName))

    const current = project.productionQcId ? qcs.find((q) => q.id === project.productionQcId) : undefined
    if (current) {
      return { qc: current, keep: true, reason: `Dự án đã có QC ${current.fullName}, giữ nguyên.`, candidates }
    }

    // Ưu tiên QC đã đi đo cùng thợ đo (nắm công trình), nếu không có thì QC đang gánh ít dự án sản xuất nhất
    const surveyQc = project.surveyQcId ? qcs.find((q) => q.id === project.surveyQcId) : undefined
    if (surveyQc) return { qc: surveyQc, keep: false, reason: 'QC đã đi đo cùng thợ đo', candidates }

    const picked = candidates[0]
    return {
      qc: { id: picked.id, fullName: picked.fullName },
      keep: false,
      reason: 'QC đang phụ trách ít dự án sản xuất nhất',
      candidates,
    }
  }

  private async assignQc(
    project: { id: string; code: string; surveyQcId: string | null; productionQcId: string | null },
    dryRun: boolean,
  ): Promise<StepResult> {
    const c = await this.chooseQc(project)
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

    await this.prisma.project.update({ where: { id: project.id }, data: { productionQcId: c.qc.id } })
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
      message: `Đã giao QC ${c.qc.fullName} (${c.reason}).`,
      detail: { qcId: c.qc.id },
    }
  }

  // ===========================================================================
  // NGƯỜI DỰ KIẾN CHO PREVIEW (không ghi DB)
  // ===========================================================================
  private async suggestAssignments(
    project: {
      id: string
      surveyQcId: string | null
      productionQcId: string | null
      doors: { id: string; code: string; frameQcStatus: QcItemStatus }[]
    },
    start: Date,
    end: Date,
    now: Date,
  ): Promise<ProductionSuggestion> {
    const warnings: string[] = []
    const toCandidates = (list: WorkerCandidate[]): ProductionCandidate[] =>
      [...list]
        .sort((a, b) => a.load - b.load || a.fullName.localeCompare(b.fullName))
        .map((w) => ({ id: w.id, fullName: w.fullName, activeTasks: w.load }))

    // ---------------- Thợ cắt ----------------
    const [cutTask, fabricators] = await Promise.all([
      this.prisma.task.findFirst({
        where: { projectId: project.id, taskType: TaskType.CUT_ALUMINUM },
        orderBy: { assignedAt: 'desc' },
        select: { status: true, startedAt: true, assignedTo: { select: { id: true, fullName: true } } },
      }),
      this.loadCandidates(UserRole.WORKSHOP_FABRICATOR),
    ])
    let cutter: ProductionSuggestion['cutter']
    if (cutTask) {
      cutter = {
        person: cutTask.assignedTo,
        source: 'CURRENT',
        canEdit:
          (cutTask.status === TaskStatus.TODO && cutTask.startedAt === null) || cutTask.status === TaskStatus.REWORK,
        candidates: toCandidates(fabricators),
        reason: null,
      }
    } else {
      const picked = pickLeastBusy(fabricators, start, end)
      if (!picked) warnings.push('Chưa có tài khoản thợ cắt nào đang hoạt động.')
      cutter = {
        person: picked ? { id: picked.id, fullName: picked.fullName } : null,
        source: picked ? 'SUGGESTED' : 'UNASSIGNED',
        canEdit: true,
        candidates: toCandidates(fabricators),
        reason: picked ? 'Thợ cắt đang ít việc nhất' : 'Chưa có tài khoản thợ cắt nào đang hoạt động.',
      }
    }

    // ---------------- QC ----------------
    const choice = await this.chooseQc(project)
    if (!choice.qc) warnings.push(`QC: ${choice.reason}`)
    const qc: ProductionSuggestion['qc'] = {
      person: choice.qc ?? null,
      source: !choice.qc ? 'UNASSIGNED' : choice.keep ? 'CURRENT' : 'SUGGESTED',
      canEdit: choice.candidates.length > 0,
      candidates: choice.candidates,
      reason: choice.reason,
    }

    // ---------------- Thợ lắp khung từng bộ cửa ----------------
    const frameTasks = await this.prisma.task.findMany({
      where: { projectId: project.id, taskType: TaskType.FRAME_ASSEMBLY, doorId: { not: null } },
      orderBy: { assignedAt: 'desc' },
      select: {
        doorId: true,
        status: true,
        startedAt: true,
        dueAt: true,
        assignedTo: { select: { id: true, fullName: true } },
      },
    })
    const latest = new Map<string, (typeof frameTasks)[number]>()
    for (const t of frameTasks) if (t.doorId && !latest.has(t.doorId)) latest.set(t.doorId, t)
    const activeTask = (doorId: string) => {
      const t = latest.get(doorId)
      return t && !isStaleUnstartedTask(t, now) ? t : undefined
    }

    const toAssign = project.doors.filter((d) => d.frameQcStatus !== QcItemStatus.PASSED && !activeTask(d.id))
    const allInstallers = await this.loadCandidates(UserRole.ON_SITE_INSTALLER)
    const { free, blocked } = await this.splitCustomerBusy(allInstallers, start, end)
    const plan = planFrameAssignmentsFlat(
      free,
      toAssign.map((d) => ({ id: d.id, code: d.code })),
      start,
      end,
    )
    const plannedByDoor = new Map(plan.assignments.map((a) => [a.doorId, a]))
    const frameCandidates = toCandidates(free)

    if (toAssign.length > 0) {
      if (allInstallers.length === 0) warnings.push('Chưa có tài khoản thợ lắp nào đang hoạt động.')
      else if (free.length === 0) {
        warnings.push(
          `Mọi thợ lắp (${blocked.map((b) => b.fullName).join(', ')}) đang có lịch hẹn gặp khách trùng khung ${fmtVn(start)} - ${fmtVn(end)}.`,
        )
      }
    }

    const doors = project.doors.map((d): ProductionSuggestion['doors'][number] => {
      const t = latest.get(d.id)
      if (d.frameQcStatus === QcItemStatus.PASSED) {
        return {
          doorId: d.id,
          doorCode: d.code,
          installer: t?.assignedTo ?? null,
          source: 'CURRENT',
          canEdit: false,
          candidates: null,
          reason: 'Bộ cửa đã QC khung đạt.',
        }
      }
      const current = activeTask(d.id)
      if (current) {
        return {
          doorId: d.id,
          doorCode: d.code,
          installer: current.assignedTo,
          source: 'CURRENT',
          canEdit:
            (current.status === TaskStatus.TODO && current.startedAt === null) || current.status === TaskStatus.REWORK,
          candidates: frameCandidates,
          reason: null,
        }
      }
      const a = plannedByDoor.get(d.id)
      return {
        doorId: d.id,
        doorCode: d.code,
        installer: a ? { id: a.workerId, fullName: a.workerName } : null,
        source: a ? 'SUGGESTED' : 'UNASSIGNED',
        canEdit: true,
        candidates: frameCandidates,
        reason: a ? null : 'Không có thợ lắp nào rảnh trong khung giờ sản xuất.',
      }
    })

    return {
      cutter,
      qc,
      doors,
      mode: plan.assignments.length > 0 ? plan.mode : null,
      warnings,
    }
  }

  // ===========================================================================
  // ĐỔI THỢ SẢN XUẤT (sau khi chốt, hoặc ngay lúc chốt theo lựa chọn ở preview)
  // ===========================================================================
  /**
   * Đổi thợ cắt / QC / thợ lắp khung theo bộ cửa. Kiểm tra hết trước khi ghi.
   * Thứ tự ghi: thợ lắp khung -> thợ cắt -> QC (phần dễ 409 nhất làm trước).
   */
  async changeAssignees(projectId: string, dto: ChangeProductionAssigneesDto, ownerId: string) {
    const doors = dto.doors ?? []
    if (dto.cutterId === undefined && dto.qcId === undefined && doors.length === 0) {
      throw new BadRequestException('Phải truyền cutterId, qcId hoặc doors (đổi thợ lắp khung theo bộ cửa).')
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
        manufacturingDeadline: true,
        installScheduledAt: true,
        productionQcId: true,
      },
    })
    if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    if (project.status !== ProjectStatus.MANUFACTURING) {
      throw new BadRequestException(`Chỉ đổi người sản xuất khi dự án ở MANUFACTURING (hiện tại: ${project.status}).`)
    }

    // Khung giờ: chỉ cần khi đổi thợ cắt / thợ lắp khung
    const now = new Date()
    let win: { start: Date; end: Date } | null = null
    let deadline: Date | null = null
    if (dto.cutterId !== undefined || doors.length > 0) {
      if (!project.manufacturingDeadline) {
        throw new BadRequestException('Dự án chưa có hạn chót xưởng (manufacturingDeadline), hãy giao tay.')
      }
      const factoryDeadline = project.manufacturingDeadline
      deadline =
        project.installScheduledAt && project.installScheduledAt.getTime() < factoryDeadline.getTime()
          ? project.installScheduledAt
          : factoryDeadline
      const cfg = await this.configService.get()
      win = getAssignWindow(now, deadline, cfg.workDayStart, cfg.workDayEnd)
      if (!win) {
        throw new BadRequestException(`Hạn chót ${fmtVn(deadline)} đã qua hoặc quá sát, hãy giao tay.`)
      }
    }
    const minutesOf = (s: Date, e: Date) =>
      Math.min(MAX_DURATION_MINUTES, Math.max(1, Math.floor((e.getTime() - s.getTime()) / MINUTE_MS)))

    // ---- Kiểm tra hết trước khi ghi ----
    let cutter: { id: string; fullName: string } | null = null
    if (dto.cutterId !== undefined) {
      cutter = await this.prisma.user.findFirst({
        where: { id: dto.cutterId, role: UserRole.WORKSHOP_FABRICATOR, isActive: true },
        select: { id: true, fullName: true },
      })
      if (!cutter) throw new ConflictException('Thợ cắt không tồn tại, không hoạt động hoặc sai role.')
    }

    let qc: { id: string; fullName: string } | null = null
    if (dto.qcId !== undefined) {
      qc = await this.prisma.user.findFirst({
        where: { id: dto.qcId, role: UserRole.QC_INSPECTOR, isActive: true },
        select: { id: true, fullName: true },
      })
      if (!qc) throw new ConflictException('QC không tồn tại, không hoạt động hoặc sai role.')
    }

    if (doors.length > 0 && win) {
      const allInstallers = await this.loadCandidates(UserRole.ON_SITE_INSTALLER)
      const { free } = await this.splitCustomerBusy(allInstallers, win.start, win.end)
      const freeIds = new Set(free.map((w) => w.id))
      const notFree = [...new Set(doors.filter((d) => !freeIds.has(d.installerId)).map((d) => d.installerId))]
      if (notFree.length > 0) {
        throw new ConflictException(
          `Có thợ lắp không hoạt động hoặc đang có lịch hẹn gặp khách trùng khung ${fmtVn(win.start)} - ${fmtVn(win.end)}: ` +
            `${notFree.join(', ')}. Chọn trong suggestion.doors[].candidates của GET /production-assignment/projects/{id}/preview-confirm.`,
        )
      }
    }

    // ---- Ghi: thợ lắp khung (mọi bộ nhận nguyên khung [bắt đầu, hạn chót], giống tự phân công) ----
    let frameAssignment: unknown = null
    if (doors.length > 0 && win) {
      const { start, end } = win
      const dtoAssign = {
        assignments: doors.map((d) => ({
          doorId: d.doorId,
          installerId: d.installerId,
          durationMinutes: minutesOf(start, end),
          plannedStartAt: start.toISOString(),
        })),
      } as AssignDoorsDto
      frameAssignment = await retryOnConflict(() => this.doorAssignments.assign(projectId, 'FRAME', dtoAssign, ownerId))
    }

    // ---- Ghi: thợ cắt (task chưa bắt đầu / REWORK thì đổi người, chưa có task thì tạo mới) ----
    let cutterAssignment: unknown = null
    if (cutter && win) {
      cutterAssignment = await this.projectsService.assignFabricator(
        projectId,
        {
          fabricatorId: cutter.id,
          durationMinutes: minutesOf(win.start, win.end),
          plannedStartAt: win.start.toISOString(),
        } as AssignFabricatorDto,
        ownerId,
      )
    }

    // ---- Ghi: QC ----
    let productionQcId = project.productionQcId
    if (qc && qc.id !== project.productionQcId) {
      await this.prisma.project.update({ where: { id: projectId }, data: { productionQcId: qc.id } })
      productionQcId = qc.id
      void this.notificationsService
        ?.notifyProjectAssigned({
          userId: qc.id,
          role: UserRole.QC_INSPECTOR,
          projectCode: project.code,
          projectId,
        })
        .catch(() => undefined)
    }

    await this.prisma.auditLog.create({
      data: {
        userId: ownerId,
        action: 'CHANGE_PRODUCTION_ASSIGNEES',
        targetEntity: 'Project',
        targetId: projectId,
        metaData: {
          projectCode: project.code,
          cutterId: cutter?.id ?? null,
          previousQcId: project.productionQcId,
          qcId: qc?.id ?? null,
          doors: doors.map((d) => ({ doorId: d.doorId, installerId: d.installerId })),
        } as unknown as Prisma.InputJsonValue,
      },
    })

    // Nay đã đủ người thì xóa cảnh báo "bù thợ thất bại" cũ
    if (!(await this.needsTopUp(projectId))) await this.clearTopUpIssue(projectId)

    return {
      message: 'Đã đổi người phụ trách sản xuất.',
      cutter: cutter ? { id: cutter.id, fullName: cutter.fullName, assignment: cutterAssignment } : null,
      qc: qc ? { id: qc.id, fullName: qc.fullName } : null,
      productionQcId,
      frameAssignment,
    }
  }

  /** Dùng khi chốt sản xuất: lỗi phần chọn tay không làm hỏng việc chốt, chỉ báo lại cho FE chọn lại */
  async changeAssigneesSafely(projectId: string, dto: ChangeProductionAssigneesDto, ownerId: string) {
    try {
      return { success: true as const, result: await this.changeAssignees(projectId, dto, ownerId) }
    } catch (error) {
      return { success: false as const, error: this.errorText(error) }
    }
  }
  // ===========================================================================
  // Tiện ích
  // ===========================================================================

  /**
- Thợ theo role. Sản xuất KHÔNG xét trùng giờ (busy rỗng), chỉ xét số việc đang mở (load).
   */
  private async loadCandidates(role: UserRole): Promise<WorkerCandidate[]> {
    const users = await this.prisma.user.findMany({
      where: { role, isActive: true },
      select: { id: true, fullName: true },
      orderBy: { fullName: 'asc' },
    })
    if (users.length === 0) return []

    const tasks = await this.prisma.task.findMany({
      where: { assignedToId: { in: users.map((u) => u.id) }, status: { in: ACTIVE_TASK_STATUSES } },
      select: { assignedToId: true },
    })
    return users.map((u) => ({
      id: u.id,
      fullName: u.fullName,
      load: tasks.filter((t) => t.assignedToId === u.id).length,
      busy: [],
    }))
  }

  private frameMessage(
    mode: 'SINGLE' | 'SPLIT',
    assignments: { workerName: string }[],
    unassignedCodes: string[],
    planned: boolean,
  ) {
    const names = [...new Set(assignments.map((a) => a.workerName))].join(', ')
    const verb = planned ? 'Sẽ giao' : 'Đã giao'
    const base =
      mode === 'SINGLE'
        ? `${verb} ${assignments.length} bộ cửa cho thợ lắp khung ${names}.`
        : `${verb} ${assignments.length} bộ cửa lắp khung, chia cho các thợ rảnh: ${names}.`
    return unassignedCodes.length > 0 ? `${base} Chưa giao được: ${unassignedCodes.join(', ')}.` : base
  }

  /** Tách thợ đang có việc gặp khách (đo / thi công) chồng khung giờ ra khỏi danh sách ứng viên lắp khung */
  private async splitCustomerBusy(workers: WorkerCandidate[], start: Date, end: Date) {
    if (workers.length === 0) return { free: workers, blocked: [] as WorkerCandidate[] }
    const tasks = await this.prisma.task.findMany({
      where: {
        assignedToId: { in: workers.map((w) => w.id) },
        taskType: { in: [TaskType.SURVEY, TaskType.ON_SITE_INSTALLATION] },
        status: { in: ACTIVE_TASK_STATUSES },
        dueAt: { not: null },
      },
      select: { assignedToId: true, plannedStartAt: true, assignedAt: true, dueAt: true },
    })
    const blockedIds = new Set(
      tasks.filter((t) => t.dueAt && rangesOverlap(start, end, taskStart(t), t.dueAt)).map((t) => t.assignedToId),
    )
    return {
      free: workers.filter((w) => !blockedIds.has(w.id)),
      blocked: workers.filter((w) => blockedIds.has(w.id)),
    }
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
    report: { success: boolean; steps: StepResult[] },
    success: boolean,
    quiet: boolean,
  ) {
    // Chạy ngầm mà chẳng giao thêm được ai thì không ghi gì, tránh spam audit / thông báo mỗi 10 phút
    if (quiet && !report.steps.some((s) => s.status === 'ASSIGNED')) return

    await this.prisma.project.update({
      where: { id: project.id },
      data: {
        productionAssignmentReport: {
          runAt: new Date().toISOString(),
          ...report,
        } as unknown as Prisma.InputJsonValue,
      },
    })
    await this.prisma.auditLog.create({
      data: {
        userId: ownerId,
        action: quiet ? 'AUTO_TOP_UP_PRODUCTION' : 'AUTO_ASSIGN_PRODUCTION',
        targetEntity: 'Project',
        targetId: project.id,
        metaData: { projectCode: project.code, success, steps: report.steps } as unknown as Prisma.InputJsonValue,
      },
    })

    if (!success && !quiet) {
      const problems = report.steps.filter((s) => s.status === 'UNASSIGNED').map((s) => s.message)
      void this.notificationsService
        ?.sendToRoles([UserRole.SHOP_OWNER], {
          title: 'Tự phân công sản xuất chưa đủ người',
          content: `Dự án ${project.code}: ${problems.join(' | ')}`,
          type: NotificationType.TASK_OVERDUE,
          referenceType: 'Project',
          referenceId: project.id,
          metadata: { kind: 'AUTO_ASSIGN_INCOMPLETE', projectId: project.id, projectCode: project.code },
        })
        .catch(() => undefined)
    }
  }
}
