/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion */
/**
 * production-assignment.service.ts - PHÂN CÔNG TỰ ĐỘNG KHI ĐI SẢN XUẤT
 *
 * Gọi ở 3 chỗ:
 *   1. ProjectsService.confirmProduction:
 *        - buildConfirmationData()  (trước transaction): tính hạn chót xưởng, ĐƠN GẤP, snapshot cấu hình
 *        - runSafely()              (sau transaction)  : tự giao thợ cắt + QC + thợ lắp khung
 *   2. POST /production-assignment/projects/:id/run (chủ xưởng chạy lại / dryRun)
 *   3. topUpAll() / topUpProject(): BÙ phần còn thiếu của sản xuất.
 *        - Monitor gọi mỗi 10 phút
 *        - Luồng thi công gọi khi chủ xưởng nhập giờ thi công HÔM NAY, hoặc khi nhường thợ cho lịch hẹn khách
 *
 * KHÔNG CHIA CHẶNG: thợ cắt và thợ lắp khung cùng nhận khung [giờ bắt đầu, hạn chót] (getAssignWindow).
 * Các bộ cửa của thợ lắp khung chia đều nối tiếp trong khung đó.
 * Tỷ lệ 60/40 trong cấu hình chỉ dùng để ước tính hạn chót xưởng và cảnh báo.
 *
 * NGUYÊN TẮC: sản xuất KHÔNG có lịch hẹn với khách, nên luôn nhường thợ cho việc có lịch hẹn (đo, thi công).
 * Thợ nào đang có việc trùng giờ thì bỏ qua, thợ nào rảnh thì tự điền vào.
 *
 * Hạn chót hiệu lực = min(hạn chót xưởng, giờ thi công).
 */
import { BadRequestException, Inject, Injectable, NotFoundException, Optional, forwardRef } from '@nestjs/common'
import { Prisma, ProjectStatus, QcItemStatus, TaskStatus, TaskType, UserRole } from '@prisma/client'
import { PrismaService } from '../../database/prisma.service'
import { assertScheduleChain, fmtVn, rangesOverlap, taskStart } from '../door-assignments/door-assignment-schedule.util'
import { ACTIVE_TASK_STATUSES, startOfVnDay } from '../door-assignments/door-task.constants'
import { DoorAssignmentsService } from '../door-assignments/door-assignments.service'
import { AssignDoorsDto } from '../door-assignments/dto/assign-doors.dto'
import { NotificationsService } from '../notifications/notifications.service'
import { NotificationType } from '../notifications/schemas/notification.schema'
import { AssignFabricatorDto } from '../projects/dto/assign-fabricator.dto'
import { ProjectsService } from '../projects/projects.service'
import {
  WorkerCandidate,
  isStaleUnstartedTask,
  scheduleEarliest,
  splitProductionMinutes,
} from './production-assignment.planner'
import { WorkHours, addWorkingMinutes, snapToWork, workingSecondsBetween } from './working-time.util'
import { AutoAssignmentConfigService } from '../system-config/autoassignmentconfig.service'
import { evaluateOrder } from '../system-config/auto-assignment.calculator'

const MINUTE_MS = 60_000
const DAY_MS = 86_400_000
const MAX_DURATION_MINUTES = 43_200 // trần của AssignmentDurationDto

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

@Injectable()
export class ProductionAssignmentService {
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

    // Khung giờ làm việc: mọi mốc bắt đầu / kết thúc đều tính theo giờ làm
    const cfg = await this.configService.get()
    const wh: WorkHours = { workDayStart: cfg.workDayStart, workDayEnd: cfg.workDayEnd }
    const from = snapToWork(now, wh)
    if (deadline.getTime() - from.getTime() < 2 * MINUTE_MS) {
      throw new BadRequestException(
        `Hạn chót ${fmtVn(deadline)} nằm ngoài giờ làm việc ${cfg.workDayStart} - ${cfg.workDayEnd} ` +
          `(ca kế tiếp bắt đầu ${fmtVn(from)}), hãy giao tay.`,
      )
    }
    const windowText = `${fmtVn(from)} - ${fmtVn(deadline)}`
    // Quỹ giờ sản xuất thật = phút làm việc giữa lúc bắt đầu và hạn chót hiệu lực
    const availableMinutes = Math.floor(workingSecondsBetween(from, deadline, wh) / 60)
    const { cutMinutes, perDoorMinutes } = splitProductionMinutes(project.doors.length, cfg, availableMinutes)
    // assign() nhận durationMinutes theo đồng hồ thường: truyền (end - start) để dueAt = end
    const rawMinutes = (s: Date, e: Date) =>
      Math.min(MAX_DURATION_MINUTES, Math.max(1, Math.round((e.getTime() - s.getTime()) / MINUTE_MS)))
    const earliestOf = (list: (Date | null)[]) => {
      const ms = list.filter((d): d is Date => !!d).map((d) => d.getTime())
      return ms.length > 0 ? new Date(Math.min(...ms)) : null
    }
    const steps: StepResult[] = []
    // Lắp khung chỉ bắt đầu SAU KHI cắt xong
    let frameFrom = from

    // ---------------- Thợ cắt ----------------
    const cutTask = await this.prisma.task.findFirst({
      where: { projectId, taskType: TaskType.CUT_ALUMINUM },
      orderBy: { assignedAt: 'desc' },
      select: { id: true, status: true, dueAt: true },
    })
    if (cutTask) {
      steps.push({ step: 'CUTTER', status: 'SKIPPED', message: 'Dự án đã có thợ cắt, giữ nguyên.' })
      if (cutTask.status !== TaskStatus.DONE && cutTask.dueAt && cutTask.dueAt.getTime() > frameFrom.getTime()) {
        frameFrom = snapToWork(cutTask.dueAt, wh)
      }
    } else {
      const fabricators = await this.loadCandidates(UserRole.WORKSHOP_FABRICATOR, { dayOf: from })
      const cutPlan = scheduleEarliest(
        fabricators,
        [{ id: projectId, code: 'cắt nhôm', minutes: cutMinutes }],
        from,
        deadline,
        wh,
      )
      const slot = cutPlan.assignments[0]
      if (!slot) {
        const suggestedAt = earliestOf(cutPlan.unassigned.map((u) => u.suggestedAt))
        steps.push({
          step: 'CUTTER',
          status: 'UNASSIGNED',
          message:
            fabricators.length === 0
              ? 'Chưa có tài khoản thợ cắt nào đang hoạt động.'
              : `Không đủ quỹ giờ: cần ${cutMinutes} phút làm việc nhưng ${windowText} chỉ có ${availableMinutes} phút` +
                (suggestedAt ? ` (thợ rảnh từ ${fmtVn(suggestedAt)}).` : '.') +
                ' Hãy dời ngày bàn giao hoặc giao tay.',
          suggestedAt: suggestedAt?.toISOString() ?? null,
        })
        if (suggestedAt) frameFrom = addWorkingMinutes(suggestedAt, cutMinutes, wh)
      } else {
        frameFrom = slot.end
        const slotText = `${fmtVn(slot.start)} - ${fmtVn(slot.end)}`
        if (dryRun) {
          steps.push({
            step: 'CUTTER',
            status: 'PLANNED',
            message: `Sẽ giao thợ cắt ${slot.workerName} (${slotText}).`,
            detail: { fabricatorId: slot.workerId, start: slot.start.toISOString(), end: slot.end.toISOString() },
          })
        } else {
          try {
            const dto = {
              fabricatorId: slot.workerId,
              durationMinutes: rawMinutes(slot.start, slot.end),
              plannedStartAt: slot.start.toISOString(),
            } as AssignFabricatorDto
            await this.projectsService.assignFabricator(projectId, dto, ownerId)
            steps.push({
              step: 'CUTTER',
              status: 'ASSIGNED',
              message: `Đã giao thợ cắt ${slot.workerName} (${slotText}).`,
              detail: { fabricatorId: slot.workerId },
            })
          } catch (error) {
            steps.push({ step: 'CUTTER', status: 'UNASSIGNED', message: this.errorText(error) })
          }
        }
      }
    }

    // ---------------- QC ----------------
    steps.push(await this.assignQc(project, dryRun))

    // ---------------- Thợ lắp khung (sau khi cắt, nối tiếp, không chồng giờ) ----------------
    const existingFrameTasks = await this.prisma.task.findMany({
      where: { projectId, taskType: TaskType.FRAME_ASSEMBLY, doorId: { not: null } },
      select: { doorId: true, status: true, startedAt: true, dueAt: true },
    })
    // Việc lắp khung CHƯA BẮT ĐẦU của các ngày trước: coi như chưa giao, xếp lại cho thợ rảnh.
    const hasTask = new Set(existingFrameTasks.filter((t) => !isStaleUnstartedTask(t, now)).map((t) => t.doorId))
    const doorsToAssign = project.doors.filter((d) => d.frameQcStatus !== QcItemStatus.PASSED && !hasTask.has(d.id))

    if (doorsToAssign.length === 0) {
      steps.push({ step: 'FRAME', status: 'SKIPPED', message: 'Mọi bộ cửa đã có thợ lắp khung.' })
    } else {
      const installers = await this.loadCandidates(UserRole.ON_SITE_INSTALLER, { dayOf: frameFrom })
      const jobs = doorsToAssign.map((d) => ({ id: d.id, code: d.code, minutes: perDoorMinutes }))
      const result = scheduleEarliest(installers, jobs, frameFrom, deadline, wh)
      const unassignedCodes = result.unassigned.map((u) => u.jobCode)
      const suggestedAt = earliestOf(result.unassigned.map((u) => u.suggestedAt))
      const suggestText = suggestedAt ? ` Sớm nhất lúc ${fmtVn(suggestedAt)}.` : ''
      const mode = new Set(result.assignments.map((a) => a.workerId)).size > 1 ? 'SPLIT' : 'SINGLE'

      if (result.assignments.length === 0) {
        steps.push({
          step: 'FRAME',
          status: 'UNASSIGNED',
          message:
            installers.length === 0
              ? 'Chưa có tài khoản thợ lắp nào đang hoạt động.'
              : `Không đủ quỹ giờ để lắp khung các bộ ${unassignedCodes.join(', ')} trước hạn chót ${fmtVn(deadline)}` +
                (suggestedAt ? ` (sớm nhất ${fmtVn(suggestedAt)}).` : '.') +
                ' Hãy dời ngày bàn giao hoặc giao tay.',
          suggestedAt: suggestedAt?.toISOString() ?? null,
        })
      } else if (dryRun) {
        steps.push({
          step: 'FRAME',
          status: 'PLANNED',
          message: this.frameMessage(mode, result.assignments, unassignedCodes, true) + suggestText,
          suggestedAt: suggestedAt?.toISOString() ?? null,
          detail: {
            mode,
            perDoorMinutes,
            assignments: result.assignments.map((a) => ({
              doorCode: a.jobCode,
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
              doorId: a.jobId,
              installerId: a.workerId,
              durationMinutes: rawMinutes(a.start, a.end),
              plannedStartAt: a.start.toISOString(),
            })),
          } as AssignDoorsDto
          await this.doorAssignments.assign(projectId, 'FRAME', dto, ownerId)
          steps.push({
            step: 'FRAME',
            status: unassignedCodes.length > 0 ? 'UNASSIGNED' : 'ASSIGNED',
            message: this.frameMessage(mode, result.assignments, unassignedCodes, false) + suggestText,
            suggestedAt: suggestedAt?.toISOString() ?? null,
            detail: { mode, unassignedDoors: unassignedCodes, perDoorMinutes },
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
        cutMinutes,
        perDoorMinutes,
      },
      steps,
    }

    if (!dryRun) await this.persistAndNotify(project, ownerId, report, success, opts.quiet ?? false)
    return report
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

  /**
   * Kiểm tra 1 dự án: đã phân công sản xuất đủ chưa? Chưa đủ thì giao bù cho thợ rảnh (chạy ngầm, không spam thông báo).
   * Luồng thi công gọi hàm này khi chủ xưởng nhập giờ thi công hôm nay.
   */
  async topUpProject(projectId: string, ownerId: string) {
    if (!(await this.needsTopUp(projectId))) {
      return { skipped: true as const, message: 'Sản xuất đã được phân công đủ, không cần xếp thêm.' }
    }
    try {
      const report = await this.run(projectId, ownerId, false, { quiet: true })
      return { skipped: false as const, report }
    } catch (error) {
      return { skipped: false as const, error: this.errorText(error) }
    }
  }

  /** Monitor gọi mỗi 10 phút: quét mọi dự án đang sản xuất, điền thợ rảnh vào chỗ còn thiếu */
  async topUpAll(now = new Date()) {
    const projects = await this.prisma.project.findMany({
      where: {
        status: ProjectStatus.MANUFACTURING,
        manufacturingDeadline: { gt: new Date(now.getTime() + 2 * MINUTE_MS) },
        productionConfirmedById: { not: null },
      },
      select: { id: true, productionConfirmedById: true },
    })
    let filled = 0
    for (const p of projects) {
      if (!p.productionConfirmedById) continue
      const r = await this.topUpProject(p.id, p.productionConfirmedById)
      if (!r.skipped && 'report' in r && r.report.steps.some((s) => s.status === 'ASSIGNED')) filled += 1
    }
    return { checked: projects.length, filled }
  }

  // ===========================================================================
  // QC
  // ===========================================================================
  private async assignQc(
    project: { id: string; code: string; surveyQcId: string | null; productionQcId: string | null },
    dryRun: boolean,
  ): Promise<StepResult> {
    const qcs = await this.prisma.user.findMany({
      where: { role: UserRole.QC_INSPECTOR, isActive: true },
      select: { id: true, fullName: true },
      orderBy: { fullName: 'asc' },
    })
    if (qcs.length === 0) {
      return { step: 'QC', status: 'UNASSIGNED', message: 'Không có tài khoản QC nào đang hoạt động.' }
    }

    const current = project.productionQcId ? qcs.find((q) => q.id === project.productionQcId) : undefined
    if (current) {
      return { step: 'QC', status: 'SKIPPED', message: `Dự án đã có QC ${current.fullName}, giữ nguyên.` }
    }

    // Ưu tiên QC đã đi đo cùng thợ đo (nắm công trình), nếu không có thì QC đang gánh ít dự án sản xuất nhất
    let picked = project.surveyQcId ? qcs.find((q) => q.id === project.surveyQcId) : undefined
    let reason = 'QC đã đi đo cùng thợ đo'
    if (!picked) {
      const counts = await this.prisma.project.groupBy({
        by: ['productionQcId'],
        where: { status: ProjectStatus.MANUFACTURING, productionQcId: { in: qcs.map((q) => q.id) } },
        _count: { _all: true },
      })
      const load = new Map(counts.map((c) => [c.productionQcId, c._count._all]))
      picked = [...qcs].sort(
        (a, b) => (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0) || a.fullName.localeCompare(b.fullName),
      )[0]
      reason = 'QC đang phụ trách ít dự án sản xuất nhất'
    }

    if (dryRun) {
      return {
        step: 'QC',
        status: 'PLANNED',
        message: `Sẽ giao QC ${picked.fullName} (${reason}).`,
        detail: { qcId: picked.id },
      }
    }

    await this.prisma.project.update({ where: { id: project.id }, data: { productionQcId: picked.id } })
    void this.notificationsService
      ?.notifyProjectAssigned({
        userId: picked.id,
        role: UserRole.QC_INSPECTOR,
        projectCode: project.code,
        projectId: project.id,
      })
      .catch(() => undefined)
    return {
      step: 'QC',
      status: 'ASSIGNED',
      message: `Đã giao QC ${picked.fullName} (${reason}).`,
      detail: { qcId: picked.id },
    }
  }

  // ===========================================================================
  // Tiện ích
  // ===========================================================================

  /**
   * Thợ theo role kèm điểm bận và các khung giờ đang giữ (mọi dự án, mọi loại việc).
   * load = số việc có khung giờ giao với NGÀY `dayOf` (mặc định hôm nay), không còn trọng số x2.
   */
  private async loadCandidates(role: UserRole, opts: { dayOf?: Date } = {}): Promise<WorkerCandidate[]> {
    const users = await this.prisma.user.findMany({
      where: { role, isActive: true },
      select: { id: true, fullName: true },
      orderBy: { fullName: 'asc' },
    })
    if (users.length === 0) return []

    const tasks = await this.prisma.task.findMany({
      where: { assignedToId: { in: users.map((u) => u.id) }, status: { in: ACTIVE_TASK_STATUSES } },
      select: { assignedToId: true, taskType: true, plannedStartAt: true, assignedAt: true, dueAt: true },
    })
    const dayStart = startOfVnDay(opts.dayOf ?? new Date())
    const dayEnd = new Date(dayStart.getTime() + DAY_MS)
    return users.map((u) => {
      const mine = tasks.filter((t) => t.assignedToId === u.id)
      return {
        id: u.id,
        fullName: u.fullName,
        load: mine.filter((t) => !!t.dueAt && rangesOverlap(dayStart, dayEnd, taskStart(t), t.dueAt)).length,
        busy: mine.flatMap((t) => (t.dueAt ? [{ start: taskStart(t), end: t.dueAt }] : [])),
      }
    })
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
