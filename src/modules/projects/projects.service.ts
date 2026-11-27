/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unused-vars */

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
import {
  AluminumSystem,
  DiscountType,
  DoorType,
  ExpenseType,
  GlassOrderStatus,
  Prisma,
  ProjectStatus,
  QcItemStatus,
  QcStage,
  SurveyQcStatus,
  TaskStatus,
  TaskType,
  UserRole,
} from '@prisma/client'
import { Decimal } from '@prisma/client/runtime/client'
import { randomUUID } from 'node:crypto'
import { PrismaService } from '../../database/prisma.service'
import {
  ProjectSchedule,
  assertScheduleChain,
  fmtVn,
  getKindWindow,
  rangesOverlap,
  taskStart,
} from '../door-assignments/door-assignment-schedule.util'
import {
  ACTIVE_TASK_STATUSES,
  CLEANING_PROJECT_STATUSES,
  DOOR_TASK_TYPES,
  DOOR_TASK_WORK_NAME,
  NO_APPOINTMENT_TASK_TYPES,
  START_TOLERANCE_MS,
  TASK_TYPE_TO_KIND,
  getStartGate,
  isTaskLateStart,
} from '../door-assignments/door-task.constants'
import { CutListService, LONG_TX_OPTIONS } from '../doorCutItem/cutlist.service'
import {
  DEFAULT_UNIT_PRICE_XINGFA_65,
  calculateDoorAreaM2,
  calculateDoorPriceBreakdown,
  calculateProjectAreaM2,
  calculateProjectQuoted,
  isSurveyDoorMeasured,
} from '../doors/door-measurement.utils'
import { NotificationsService } from '../notifications/notifications.service'
import { QcEvidenceCategory } from '../qc/dto/qc-evidence-category.enum'
import type { QcEvidenceFile } from '../qc/qc-evidence-storage.service'
import { QcEvidenceStorageService } from '../qc/qc-evidence-storage.service'
import { SurveyAssignmentService } from '../survey-assignment/surveyassignment.service'
import { getAssignmentDurationMinutes } from './assignment-duration.util'
import { ApplyProjectDiscountDto } from './dto/apply-project-discount.dto'
import { AssignFabricatorDto } from './dto/assign-fabricator.dto'
import { AssignSurveyorDto } from './dto/assign-surveyor.dto'
import { CancelProjectDto } from './dto/cancel-project.dto'
import { CompleteHandoverDto } from './dto/complete-handover.dto'
import { ConfirmDepositDto } from './dto/confirm-deposit.dto'
import { CreateProjectExpenseDto } from './dto/create-project-expense.dto'
import { CreateProjectDto } from './dto/create-project.dto'
import { DiscountStatisticsQueryDto } from './dto/discount-statistics-query.dto'
import { FABRICATOR_WORK_STAGE_LABELS } from './dto/fabricator-work-stage.enum'
import { QueryProjectDiscountsDto } from './dto/query-project-discounts.dto'
import { CheckInEvidenceSourceType, QueryCheckInEvidenceDto } from './dto/query-check-in-evidence.dto'
import { QueryMaterialUsageStatisticsDto } from './dto/query-material-usage-statistics.dto'
import { DoorVariantImageStorageService } from '../door-variants/door-variant-image-storage.service'
import { QcOverviewTab, QueryQcOverviewDto } from './dto/query-qc-overview.dto'
import { QueryWorkAssignmentsDto } from './dto/query-work-assignments.dto'
import { RequestAdditionalDoorSurveyDto } from './dto/request-additional-door-survey.dto'
import { SubmitGlassQcDto } from './dto/submit-glass-qc.dto'
import { SubmitHandoverQcDto } from './dto/submit-handover-qc.dto'
import { SubmitSiteQcDto } from './dto/submit-site-qc.dto'
import { SubmitSurveyQcDto } from './dto/submit-survey-qc.dto'
import { SubmitWorkshopQcDto } from './dto/submit-workshop-qc.dto'
import { UpdateProjectExpenseDto } from './dto/update-project-expense.dto'
import { UpdateProjectTotalPriceDto } from './dto/update-project-total-price.dto'
import { UpdateProjectUnitPriceDto } from './dto/update-project-unit-price.dto'
import { UpdateProjectDto } from './dto/update-project.dto'
import { UpdateSurveyorProjectDetailsDto } from './dto/update-surveyor-project-details.dto'
import { UploadCustomerConfirmationEvidenceDto } from './dto/upload-customer-confirmation-evidence.dto'
import { FabricatorWorkProgress, getFabricatorWorkStage } from './fabricator-work-stage.util'
import { ProductionAssignmentService } from '../productionAssignment/productionassignment.service'
import { loadWorkHours, workingSecondsBetween } from '../productionAssignment/working-time.util'
/**
 * Giao thợ cắt được từ QUOTED (thợ cắt kiểm tra cây nhôm trong kho, nhập phần hỏng theo từng loại cây
 * trước khi chủ xưởng chốt) đến PRODUCTION_CONFIRMED (cắt).
 * Cũng là các trạng thái mà thợ cắt được tính là "đang bận" với dự án đó.
 */
const FABRICATOR_ASSIGNABLE_STATUSES: ProjectStatus[] = [ProjectStatus.MANUFACTURING]

/** Các trạng thái cho phép chủ xưởng giao tay thợ đo */
const SURVEY_ASSIGNABLE_STATUSES: ProjectStatus[] = [
  ProjectStatus.PENDING,
  ProjectStatus.SURVEYING,
  ProjectStatus.QUOTED,
]

/** Số mã thanh / bộ cửa tối đa hiện trong thông báo lỗi */
const MAX_LABELS_IN_MESSAGE = 10

/** 1 dòng trong hàng chờ QC theo thợ (bộ cửa thợ đã báo xong, chờ QC) */
export interface QcWorkerQueueRow {
  taskId: string
  doorId: string
  doorCode: string
  doorType: DoorType
  project: { id: string; code: string; name: string; status: ProjectStatus }
  completedAt: Date | null
  dueAt: Date | null
  isLate: boolean
  reworkCount: number
}

type FabricatorProjectStageInput = { id: string; status: ProjectStatus }

type FabricatorStageProgress = FabricatorWorkProgress & {
  projectStatus: ProjectStatus
}

type AutoAssignResult = Awaited<ReturnType<SurveyAssignmentService['autoAssign']>>

type SurveyAutoAssignOutcome =
  | {
      project: AutoAssignResult['project']
      surveyAssignment: Omit<AutoAssignResult, 'project'> & { success: true }
    }
  | {
      project: null
      surveyAssignment: { success: false; error: string }
    }

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => QcEvidenceStorageService))
    private readonly evidenceStorage: QcEvidenceStorageService,
    @Optional()
    @Inject(forwardRef(() => SurveyAssignmentService))
    private readonly surveyAssignment?: SurveyAssignmentService,
    @Optional()
    @Inject(forwardRef(() => NotificationsService))
    private readonly notificationsService?: NotificationsService,
    @Optional()
    @Inject(forwardRef(() => CutListService))
    private readonly cutListService?: CutListService,
    @Inject(forwardRef(() => ProductionAssignmentService))
    private readonly productionAssignment?: ProductionAssignmentService,
    @Optional()
    private readonly variantImageStorage?: DoorVariantImageStorageService,
  ) {}

  private async getFabricatorStageProgress(
    projects: FabricatorProjectStageInput[],
  ): Promise<Map<string, FabricatorStageProgress>> {
    const uniqueProjects = [...new Map(projects.map((project) => [project.id, project])).values()]
    if (uniqueProjects.length === 0) return new Map()

    const projectIds = uniqueProjects.map((project) => project.id)
    const manufacturingIds = uniqueProjects
      .filter((project) => project.status === ProjectStatus.MANUFACTURING)
      .map((project) => project.id)
    const [trims, cutItems, plans] = await Promise.all([
      this.prisma.projectProfileTrim.findMany({
        where: { projectId: { in: projectIds } },
        select: {
          projectId: true,
          ruleId: true,
          isInspected: true,
          inspectedAt: true,
          qcStatus: true,
          qcCheckedAt: true,
        },
      }),
      this.prisma.doorCutItem.findMany({
        where: { projectId: { in: projectIds } },
        select: { projectId: true, isCut: true, qcStatus: true },
      }),
      this.prisma.cutListPlan.findMany({
        where: { projectId: { in: manufacturingIds } },
        select: { projectId: true, ruleId: true },
      }),
    ])

    const trimsByProject = new Map<string, typeof trims>()
    for (const trim of trims) {
      const current = trimsByProject.get(trim.projectId) ?? []
      current.push(trim)
      trimsByProject.set(trim.projectId, current)
    }
    const cutItemsByProject = new Map<string, typeof cutItems>()
    for (const item of cutItems) {
      const current = cutItemsByProject.get(item.projectId) ?? []
      current.push(item)
      cutItemsByProject.set(item.projectId, current)
    }
    const requiredProfiles = new Map<string, Set<string>>()
    for (const p of plans) {
      const set = requiredProfiles.get(p.projectId) ?? new Set<string>()
      set.add(p.ruleId)
      requiredProfiles.set(p.projectId, set)
    }

    return new Map(
      uniqueProjects.map((project) => {
        const projectTrims = trimsByProject.get(project.id) ?? []
        const projectCutItems = cutItemsByProject.get(project.id) ?? []
        const requiredRuleIds = requiredProfiles.get(project.id)
        const relevantTrims = requiredRuleIds
          ? [...requiredRuleIds].map((ruleId) => projectTrims.find((trim) => trim.ruleId === ruleId))
          : projectTrims
        const inspectedTrims = relevantTrims.filter(
          (trim): trim is (typeof projectTrims)[number] => trim !== undefined && trim.isInspected,
        )
        const materialPassed = inspectedTrims.filter(
          (trim) =>
            trim.qcStatus === QcItemStatus.PASSED &&
            !(trim.qcCheckedAt && trim.inspectedAt && trim.inspectedAt > trim.qcCheckedAt),
        )
        const materialRejected = inspectedTrims.filter(
          (trim) =>
            trim.qcStatus === QcItemStatus.REJECTED &&
            !(trim.qcCheckedAt && trim.inspectedAt && trim.inspectedAt > trim.qcCheckedAt),
        )
        const progress: FabricatorStageProgress = {
          projectStatus: project.status,
          totalProfileTypes: relevantTrims.length,
          inspectedProfileTypes: inspectedTrims.length,
          materialQcPassedProfileTypes: materialPassed.length,
          materialQcRejectedProfileTypes: materialRejected.length,
          totalCutItems: projectCutItems.length,
          cutItemsCompleted: projectCutItems.filter((item) => item.isCut).length,
          cutItemsQcPassed: projectCutItems.filter((item) => item.qcStatus === QcItemStatus.PASSED).length,
        }
        return [project.id, progress]
      }),
    )
  }
  /** Cổng bắt đầu của task THI CÔNG: theo NGÀY hẹn thi công của dự án và dự án đã xuất xưởng (khớp startWorkTask) */
  private getSiteStartGate(
    task: { status: TaskStatus; plannedStartAt: Date | null },
    project: { status: ProjectStatus; installScheduledAt: Date | null },
    now: Date,
  ) {
    const gate = getStartGate(
      { status: task.status, plannedStartAt: project.installScheduledAt ?? task.plannedStartAt },
      now,
    )
    const projectReady = project.status === ProjectStatus.READY_TO_SHIP || project.status === ProjectStatus.INSTALLING
    const startable = task.status === TaskStatus.TODO || task.status === TaskStatus.REWORK
    return { ...gate, canStartNow: startable && projectReady && !gate.isBeforeStartDay }
  }

  /** Task hiện hành của 1 bộ cửa theo loại việc, kèm thông tin thợ */
  private findDoorTask(
    db: Prisma.TransactionClient | PrismaService,
    projectId: string,
    doorId: string,
    taskType: TaskType,
  ) {
    return db.task.findFirst({
      where: { projectId, doorId, taskType },
      orderBy: { assignedAt: 'desc' },
      include: { assignedTo: { select: { id: true, fullName: true, phone: true } } },
    })
  }

  /** Task mới nhất của MỖI bộ cửa trong dự án theo loại việc (doorId -> task kèm thợ) */
  private async findLatestDoorTasks(projectId: string, taskType: TaskType) {
    const tasks = await this.prisma.task.findMany({
      where: { projectId, doorId: { not: null }, taskType },
      orderBy: { assignedAt: 'desc' },
      include: { assignedTo: { select: { id: true, fullName: true, phone: true } } },
    })
    const byDoor = new Map<string, (typeof tasks)[number]>()
    for (const task of tasks) {
      if (task.doorId && !byDoor.has(task.doorId)) byDoor.set(task.doorId, task)
    }
    return byDoor
  }

  /** Gắn thông tin thợ (từ workerId) vào danh sách biên bản QC. QcTicket.workerId chỉ trỏ logic nên phải tra User */
  private async withWorkers<T extends { workerId: string | null }>(tickets: T[]) {
    const ids = [...new Set(tickets.map((t) => t.workerId).filter((id): id is string => !!id))]
    const users = ids.length
      ? await this.prisma.user.findMany({
          where: { id: { in: ids } },
          select: { id: true, fullName: true, phone: true },
        })
      : []
    const userMap = new Map(users.map((u) => [u.id, u]))
    return tickets.map((t) => ({ ...t, worker: t.workerId ? (userMap.get(t.workerId) ?? null) : null }))
  }

  async ensureProjectExists(id: string) {
    const project = await this.prisma.project.findUnique({ where: { id }, select: { id: true } })
    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }
  }

  /**
   * Giờ bắt đầu dự kiến của 1 task:
   *   - Có `requested`: dùng đúng giờ đó, không được ở quá khứ.
   *   - Không có: lấy `floor` (VD ngày hẹn đo) nếu còn ở tương lai, ngược lại bắt đầu ngay (now).
   */
  private resolvePlannedStart(requested: string | undefined, now: Date, floor?: Date | null): Date {
    if (requested) {
      const start = new Date(requested)
      if (start.getTime() < now.getTime() - START_TOLERANCE_MS) {
        throw new BadRequestException(`Giờ bắt đầu dự kiến ${fmtVn(start)} đã ở quá khứ.`)
      }
      return start
    }
    return floor && floor.getTime() > now.getTime() ? floor : now
  }

  /** Việc phải kết thúc trước mốc giới hạn (VD ngày hẹn thi công). Không có mốc thì bỏ qua. */
  private assertDueWithinLimit(dueAt: Date, maxDueAt: Date | null | undefined, label: string) {
    if (maxDueAt && dueAt.getTime() > maxDueAt.getTime()) {
      throw new BadRequestException(
        `Hạn hoàn thành ${fmtVn(dueAt)} vượt ${label} (${fmtVn(maxDueAt)}). ` +
          'Hãy giảm thời lượng, đổi giờ bắt đầu hoặc dời mốc dự án.',
      )
    }
  }

  /**
   * Một thợ không được có hai việc chồng giờ (mọi dự án, mọi loại việc).
   * Bỏ qua chính task đang được giao lại (cùng project + loại việc, không gắn bộ cửa).
   * Chạm biên (kết thúc đúng lúc việc kia bắt đầu) là hợp lệ.
   */
  private async assertWorkerFree(
    tx: Prisma.TransactionClient,
    params: { workerId: string; projectId: string; taskType: TaskType; start: Date; end: Date },
  ) {
    // Cắt nhôm / lắp khung không có lịch hẹn: không chặn trùng giờ, và cũng không bị tính là việc bận
    if (NO_APPOINTMENT_TASK_TYPES.includes(params.taskType)) return

    const busy = await tx.task.findMany({
      where: {
        assignedToId: params.workerId,
        taskType: { notIn: NO_APPOINTMENT_TASK_TYPES },
        status: { in: ACTIVE_TASK_STATUSES },
        dueAt: { not: null },
        NOT: { projectId: params.projectId, taskType: params.taskType, doorId: null },
      },
      include: {
        project: { select: { code: true } },
        door: { select: { code: true } },
      },
      orderBy: { dueAt: 'asc' },
    })

    const workNameOf = (type: TaskType) =>
      type === TaskType.SURVEY
        ? 'khảo sát'
        : type === TaskType.CUT_ALUMINUM
          ? 'cắt nhôm'
          : (DOOR_TASK_WORK_NAME[type] ?? 'công việc')

    const conflicts: string[] = []
    for (const b of busy) {
      if (!b.dueAt) continue
      const bStart = taskStart(b)
      if (rangesOverlap(params.start, params.end, bStart, b.dueAt)) {
        const doorPart = b.door ? ` bộ ${b.door.code}` : ''
        conflicts.push(
          `việc ${workNameOf(b.taskType)}${doorPart} (${b.project.code}) từ ${fmtVn(bStart)} đến ${fmtVn(b.dueAt)}`,
        )
      }
    }

    if (conflicts.length > 0) {
      const shown = conflicts.slice(0, MAX_LABELS_IN_MESSAGE).join('; ')
      const more =
        conflicts.length > MAX_LABELS_IN_MESSAGE ? ` và ${conflicts.length - MAX_LABELS_IN_MESSAGE} việc khác` : ''
      throw new ConflictException(
        `Thợ đã có ${shown}${more}, trùng với khung giờ ${fmtVn(params.start)} - ${fmtVn(params.end)}.`,
      )
    }
  }

  /**
   * Mốc mới không được làm các việc theo bộ cửa ĐÃ xếp lịch rơi ra ngoài khung giờ của giai đoạn
   * (cùng quy tắc với DoorAssignmentsService.updateSchedule). Task cũ chưa có plannedStartAt được bỏ qua.
   */
  private async assertScheduleKeepsDoorTasks(projectId: string, next: ProjectSchedule) {
    const activeTasks = await this.prisma.task.findMany({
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
      const shown = violations.slice(0, MAX_LABELS_IN_MESSAGE).join('; ')
      const more =
        violations.length > MAX_LABELS_IN_MESSAGE ? ` và ${violations.length - MAX_LABELS_IN_MESSAGE} việc khác` : ''
      throw new ConflictException(
        `Không đổi được mốc thời gian vì ${violations.length} việc đã xếp lịch sẽ bị lệch: ${shown}${more}. ` +
          'Hãy giao lại các việc đó (giai đoạn cần dời) trước.',
      )
    }
  }

  private async assignOrReassignTask(
    tx: Prisma.TransactionClient,
    params: {
      projectId: string
      taskType: TaskType
      assignedToId: string
      durationMinutes: number
      assignedById: string
      plannedStartAt: Date
      /** Hạn chót cho phép của việc này (VD ngày hẹn thi công); bỏ trống = không giới hạn */
      maxDueAt?: Date | null
      maxDueLabel?: string
    },
  ) {
    const latestTask = await tx.task.findFirst({
      where: {
        projectId: params.projectId,
        taskType: params.taskType,
      },
      orderBy: { assignedAt: 'desc' },
    })

    const assignedAt = new Date()
    const plannedStartAt = params.plannedStartAt
    const dueAt = new Date(plannedStartAt.getTime() + params.durationMinutes * 60 * 1000)

    this.assertDueWithinLimit(dueAt, params.maxDueAt, params.maxDueLabel ?? 'mốc giới hạn')
    await this.assertWorkerFree(tx, {
      workerId: params.assignedToId,
      projectId: params.projectId,
      taskType: params.taskType,
      start: plannedStartAt,
      end: dueAt,
    })

    if (latestTask) {
      if (latestTask.status === TaskStatus.DONE) {
        throw new ConflictException('Task đã hoàn thành, không thể phân công lại.')
      }
      const canReassign =
        (latestTask.status === TaskStatus.TODO && latestTask.startedAt === null) ||
        latestTask.status === TaskStatus.REWORK
      if (!canReassign) {
        throw new ConflictException('Không thể đổi người hoặc gia hạn vì task đã bắt đầu làm.')
      }

      const updated = await tx.task.updateMany({
        where: {
          id: latestTask.id,
          assignedToId: latestTask.assignedToId,
          status: latestTask.status,
          startedAt: latestTask.startedAt,
        },
        data: {
          assignedToId: params.assignedToId,
          assignedAt,
          plannedStartAt,
          dueAt,
          overdueNotifiedAt: null,
          startOverdueNotifiedAt: null,
        },
      })
      if (updated.count !== 1) {
        throw new ConflictException('Task vừa thay đổi; không thể đổi người hoặc gia hạn.')
      }

      await tx.auditLog.create({
        data: {
          userId: params.assignedById,
          action: 'REASSIGN_WORK_TASK',
          targetEntity: 'Task',
          targetId: latestTask.id,
          metaData: {
            projectId: params.projectId,
            taskType: params.taskType,
            previousAssignedToId: latestTask.assignedToId,
            assignedToId: params.assignedToId,
            previousStatus: latestTask.status,
            status: latestTask.status,
            previousPlannedStartAt: latestTask.plannedStartAt?.toISOString() ?? null,
            plannedStartAt: plannedStartAt.toISOString(),
            previousDueAt: latestTask.dueAt?.toISOString() ?? null,
            dueAt: dueAt.toISOString(),
          },
        },
      })

      return tx.task.findUniqueOrThrow({ where: { id: latestTask.id } })
    }

    return tx.task.create({
      data: {
        projectId: params.projectId,
        assignedToId: params.assignedToId,
        taskType: params.taskType,
        status: TaskStatus.TODO,
        assignedAt,
        plannedStartAt,
        dueAt,
      },
    })
  }

  async getQcEvidenceUploadProject(id: string, category: QcEvidenceCategory) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: { id: true, status: true },
    })
    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    if (category === QcEvidenceCategory.SURVEY) {
      const allowedStatuses: ProjectStatus[] = [ProjectStatus.SURVEYING, ProjectStatus.QUOTED]
      if (!allowedStatuses.includes(project.status)) {
        throw new BadRequestException(
          `Chỉ được upload ảnh QC khảo sát khi project ở trạng thái ${allowedStatuses.join(', ')}.`,
        )
      }
    }

    const workshopCategories: QcEvidenceCategory[] = [
      QcEvidenceCategory.CUTTING,
      QcEvidenceCategory.FRAME_INSTALLATION,
      QcEvidenceCategory.GLASS,
    ]

    if (workshopCategories.includes(category)) {
      const allowedStatuses: ProjectStatus[] = [ProjectStatus.QUOTED, ProjectStatus.MANUFACTURING]
      if (!allowedStatuses.includes(project.status)) {
        throw new BadRequestException(
          `Chỉ được upload ảnh QC ${category} khi project ở trạng thái ${allowedStatuses.join(', ')}.`,
        )
      }
    } else if (category === QcEvidenceCategory.ON_SITE_INSTALLATION) {
      const allowedStatuses: ProjectStatus[] = [
        ProjectStatus.READY_TO_SHIP,
        ProjectStatus.INSTALLING,
        ProjectStatus.QC_PASSED,
      ]
      if (!allowedStatuses.includes(project.status)) {
        throw new BadRequestException(
          `Chỉ được upload ảnh QC ${category} khi project ở trạng thái ${allowedStatuses.join(', ')}.`,
        )
      }
    } else if (category === QcEvidenceCategory.FINAL_HANDOVER) {
      const allowedStatuses: ProjectStatus[] = [
        ProjectStatus.INSTALLING,
        ProjectStatus.QC_PASSED,
        ProjectStatus.HANDED_OVER,
      ]
      if (!allowedStatuses.includes(project.status)) {
        throw new BadRequestException(
          `Chỉ được upload ảnh QC ${category} khi project ở trạng thái ${allowedStatuses.join(', ')}.`,
        )
      }
    }

    return project
  }

  /** Chạy phân công tự động thợ đo; lỗi không làm hỏng thao tác chính mà được trả về trong response */
  private async runSurveyAutoAssign(projectId: string, userId: string): Promise<SurveyAutoAssignOutcome> {
    if (!this.surveyAssignment) {
      return {
        project: null,
        surveyAssignment: {
          success: false,
          error: 'Chức năng tự động phân công chưa sẵn sàng.',
        },
      }
    }
    try {
      const { project, ...summary } = await this.surveyAssignment.autoAssign(projectId, userId)
      return { project, surveyAssignment: { success: true, ...summary } }
    } catch (error) {
      return {
        project: null,
        surveyAssignment: {
          success: false,
          error: error instanceof Error ? error.message : 'Không thể tự động phân công thợ đo.',
        },
      }
    }
  }

  /**
   * [Luồng 1 - Bước 1] Khởi tạo hồ sơ công trình
   * - Không có surveyScheduledAt: giữ PENDING, chưa phân công.
   * - Có surveyScheduledAt: tự động phân công thợ đo + QC rồi chuyển SURVEYING.
   */
  async create(dto: CreateProjectDto, userId: string) {
    if (dto.code) {
      const existing = await this.prisma.project.findUnique({
        where: { code: dto.code },
      })
      if (existing) {
        throw new ConflictException(`Mã công trình '${dto.code}' đã tồn tại trong hệ thống`)
      }
    }

    const surveyAt = dto.surveyScheduledAt ? new Date(dto.surveyScheduledAt) : null
    const installAt = dto.installScheduledAt ? new Date(dto.installScheduledAt) : null
    const deliveryAt = dto.expectedDeliveryAt ? new Date(dto.expectedDeliveryAt) : null

    assertScheduleChain({
      createdAt: new Date(),
      surveyScheduledAt: surveyAt,
      installScheduledAt: installAt,
      expectedDeliveryAt: deliveryAt,
    })
    // Chặn cứng: bàn giao phải sau giờ hẹn đo + thời gian khóa ca đo
    if (surveyAt && deliveryAt && this.surveyAssignment) {
      await this.surveyAssignment.assertDeliveryAfterSurvey(surveyAt, deliveryAt)
    }
    const project = await this.prisma.project.create({
      data: {
        code: dto.code ?? `PRJ-${new Date().getFullYear()}-${randomUUID().toUpperCase()}`,
        name: dto.name,
        clientName: dto.clientName,
        clientPhone: dto.clientPhone,
        clientAddress: dto.clientAddress,
        ...(dto.system !== undefined && { system: dto.system }),
        ...(dto.aluminumColor !== undefined && { aluminumColor: dto.aluminumColor.trim() || null }),
        ...(surveyAt && { surveyScheduledAt: surveyAt }),
        ...(installAt && { installScheduledAt: installAt }),
        ...(deliveryAt && { expectedDeliveryAt: deliveryAt }),
        // Luôn tạo ở PENDING; autoAssign sẽ chuyển sang SURVEYING khi có ngày hẹn đo
        status: ProjectStatus.PENDING,
      },
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'CREATE_PROJECT',
        targetEntity: 'Project',
        targetId: project.id,
        metaData: {
          code: project.code,
          name: project.name,
          surveyScheduledAt: project.surveyScheduledAt?.toISOString() ?? null,
          installScheduledAt: project.installScheduledAt?.toISOString() ?? null,
          expectedDeliveryAt: project.expectedDeliveryAt?.toISOString() ?? null,
        },
      },
    })

    if (!project.surveyScheduledAt) {
      return { ...project, surveyAssignment: null }
    }

    const result = await this.runSurveyAutoAssign(project.id, userId)
    return { ...(result.project ?? project), surveyAssignment: result.surveyAssignment }
  }

  /**
   * Lấy danh sách công trình theo dõi tiến độ
   */
  async findAll(status?: ProjectStatus) {
    const projects = await this.prisma.project.findMany({
      where: status ? { status } : undefined,
      include: {
        doors: {
          select: {
            rawWidth: true,
            rawHeight: true,
            quantity: true,
            componentMeasurements: true,
            componentPanels: true,
            numPanels: true,
            system: true,
            glassType: true,
            systemNameSnapshot: true,
            aluminumColor: true,
            glassNameSnapshot: true,
            framePriceSnapshot: true,
            glassPriceSnapshot: true,
            glassWidthTheory: true,
            glassHeightTheory: true,
            variantRule: {
              select: {
                requiresMullionDimension: true,
                components: true,
              },
            },
          },
        },
        _count: {
          select: { doors: true, tasks: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    })

    return Promise.all(
      projects.map(async (project) => {
        const { doors, ...projectData } = project
        const totalAreaM2 = calculateProjectAreaM2(doors)
        const unitPricePerM2 = Number(project.unitPricePerM2) || DEFAULT_UNIT_PRICE_XINGFA_65
        const calculatedTotalQuoted = calculateProjectQuoted(doors, unitPricePerM2)
        const storedDiscountAmount = Number(project.discountAmount) || 0
        const hasDiscount = storedDiscountAmount > 0 || project.discountType !== null

        // Giá gốc chuẩn = Tổng tiền khung + Tổng tiền kính của toàn bộ các bộ cửa
        const subtotalQuoted = calculatedTotalQuoted

        let totalQuoted = Number(project.totalQuoted)
        let discountAmount = storedDiscountAmount

        if (hasDiscount) {
          if (project.discountType === DiscountType.PERCENTAGE) {
            discountAmount = Math.round(subtotalQuoted * (Number(project.discountValue) / 100))
          } else {
            discountAmount = Number(project.discountValue) > 0 ? Number(project.discountValue) : storedDiscountAmount
          }
          totalQuoted = Math.max(0, subtotalQuoted - discountAmount)
        } else {
          totalQuoted = totalQuoted > 0 ? totalQuoted : subtotalQuoted
        }
        const status = project.status

        const needsQuoteSync = project.status === ProjectStatus.SURVEYING || project.status === ProjectStatus.QUOTED
        if (
          needsQuoteSync &&
          (status !== project.status ||
            Number(project.totalAreaM2) !== totalAreaM2 ||
            Number(project.subtotalQuoted) !== subtotalQuoted ||
            Number(project.totalQuoted) !== totalQuoted ||
            (hasDiscount && storedDiscountAmount !== discountAmount))
        ) {
          await this.prisma.project.update({
            where: { id: project.id },
            data: {
              status,
              totalAreaM2: new Decimal(totalAreaM2),
              subtotalQuoted: new Decimal(subtotalQuoted),
              totalQuoted: new Decimal(totalQuoted),
              ...(hasDiscount && {
                discountAmount: new Decimal(discountAmount),
              }),
            },
          })
        }

        const depositPaid = Number(project.depositPaid) || 0
        const pendingDepositPaid =
          project.customerConfirmationPendingDepositPaid != null
            ? Number(project.customerConfirmationPendingDepositPaid)
            : null
        const effectiveDeposit = depositPaid > 0 ? depositPaid : (pendingDepositPaid ?? 0)
        const remainingAmount =
          project.status === ProjectStatus.HANDED_OVER ? 0 : Math.max(0, totalQuoted - effectiveDeposit)

        // projectData đã gồm surveyScheduledAt, installScheduledAt, expectedDeliveryAt
        return {
          ...projectData,
          status,
          totalAreaM2,
          unitPricePerM2,
          subtotalQuoted,
          discountType: project.discountType,
          discountValue: Number(project.discountValue) || 0,
          discountAmount,
          discountReason: project.discountReason,
          discountNote: project.discountNote,
          discountAppliedAt: project.discountAppliedAt,
          discountAppliedById: project.discountAppliedById,
          totalQuoted,
          depositPaid,
          pendingDepositPaid,
          remainingAmount,
        }
      }),
    )
  }

  /**
   * [Thợ đo / Thợ cắt / Thợ lắp] Lấy danh sách công trình được chủ xưởng phân công trực tiếp
   */
  async findMyAssignedProjects(userId: string, userRole: UserRole) {
    // Thợ lắp / thợ thi công: chỉ thấy project và bộ cửa được giao cho mình (task theo từng bộ cửa)
    const myDoorTaskFilter: Prisma.TaskWhereInput = {
      assignedToId: userId,
      doorId: { not: null },
      taskType: { in: DOOR_TASK_TYPES },
    }
    const assignmentFilter: Prisma.ProjectWhereInput =
      userRole === UserRole.SURVEYOR
        ? { assignedToId: userId }
        : userRole === UserRole.WORKSHOP_FABRICATOR
          ? { assignedFabricatorId: userId }
          : { tasks: { some: myDoorTaskFilter } }

    const allProjects = await this.prisma.project.findMany({
      where: assignmentFilter,
      include: {
        tasks: {
          where:
            userRole === UserRole.ON_SITE_INSTALLER
              ? myDoorTaskFilter
              : {
                  taskType: userRole === UserRole.SURVEYOR ? TaskType.SURVEY : TaskType.CUT_ALUMINUM,
                },
          select: {
            id: true,
            taskType: true,
            status: true,
            doorId: true,
            door: { select: { id: true, code: true } },
            assignedAt: true,
            plannedStartAt: true,
            dueAt: true,
            startedAt: true,
            completedAt: true,
            reworkReason: true,
          },
          orderBy: { assignedAt: 'desc' },
        },
        assignedTo: {
          select: {
            id: true,
            fullName: true,
            phone: true,
            role: true,
          },
        },
        assignedFabricator: {
          select: { id: true, fullName: true, phone: true, role: true },
        },
        assignedInstallers: {
          select: { id: true, fullName: true, phone: true, role: true },
          orderBy: { fullName: 'asc' },
        },
        doors: {
          where: userRole === UserRole.ON_SITE_INSTALLER ? { tasks: { some: myDoorTaskFilter } } : undefined,
          select: {
            id: true,
            code: true,
            doorType: true,
            rawWidth: true,
            rawHeight: true,
            quantity: true,
            componentMeasurements: true,
            componentPanels: true,
            numPanels: true,
            system: true,
            glassType: true,
            systemNameSnapshot: true,
            aluminumColor: true,
            glassNameSnapshot: true,
            framePriceSnapshot: true,
            glassPriceSnapshot: true,
            glassWidthTheory: true,
            glassHeightTheory: true,
            wallNotes: true,
            surveyQcStatus: true,
            surveyImageKey: true,
            qcTickets: {
              where: { stage: QcStage.SURVEY_INSPECTION },
              orderBy: { createdAt: 'desc' },
              take: 1,
              select: { isPassed: true, failReason: true, createdAt: true },
            },
            variantRule: {
              select: {
                variantKey: true,
                name: true,
                ruleDescription: true,
                surveyorFormGuide: true,
                requiresMullionDimension: true,
                components: true,
              },
            },
          },
          orderBy: { code: 'asc' },
        },
        _count: {
          select: { doors: true, tasks: true },
        },
      },
      orderBy: { updatedAt: 'desc' },
    })

    // Thợ đo: chưa tới NGÀY hẹn đo thì chưa nhận được task -> không hiện công trình
    const projects =
      userRole === UserRole.SURVEYOR
        ? allProjects.filter((project) => {
            const surveyTask = project.tasks.find((t) => t.taskType === TaskType.SURVEY)
            if (!surveyTask) return true
            return !getStartGate({
              status: surveyTask.status,
              plannedStartAt: surveyTask.plannedStartAt ?? project.surveyScheduledAt,
            }).isBeforeStartDay
          })
        : userRole === UserRole.ON_SITE_INSTALLER
          ? allProjects
              .map((project) => {
                const nowGate = new Date()
                const tasks = project.tasks.filter((t) => {
                  const gate =
                    t.taskType === TaskType.ON_SITE_INSTALLATION
                      ? this.getSiteStartGate(t, project, nowGate)
                      : getStartGate(t, nowGate)
                  return !gate.isBeforeStartDay
                })
                const visibleDoorIds = new Set(tasks.map((t) => t.doorId))
                return { ...project, tasks, doors: project.doors.filter((d) => visibleDoorIds.has(d.id)) }
              })
              .filter((project) => project.tasks.length > 0)
          : allProjects

    const fabricatorProgress =
      userRole === UserRole.WORKSHOP_FABRICATOR
        ? await this.getFabricatorStageProgress(projects)
        : new Map<string, FabricatorStageProgress>()

    return Promise.all(
      projects.map(async (project) => {
        const now = new Date()
        // Task khảo sát mới nhất (project.tasks đã sắp assignedAt giảm dần)
        const latestSurveyTask =
          userRole === UserRole.SURVEYOR ? project.tasks.find((t) => t.taskType === TaskType.SURVEY) : undefined
        const surveyGate = latestSurveyTask
          ? getStartGate(
              {
                status: latestSurveyTask.status,
                plannedStartAt: latestSurveyTask.plannedStartAt ?? project.surveyScheduledAt,
              },
              now,
            )
          : null
        const hideDoors = !!surveyGate && !surveyGate.canStartNow

        const doors = await Promise.all(
          project.doors.map(async (door) => {
            const isMeasured = isSurveyDoorMeasured(door)
            const priceBreakdown = calculateDoorPriceBreakdown(
              door,
              Number(project.unitPricePerM2) || DEFAULT_UNIT_PRICE_XINGFA_65,
            )
            const surveyImageUrl = door.surveyImageKey
              ? await this.evidenceStorage.createDownloadUrl(project.id, door.surveyImageKey).catch(() => null)
              : null
            return {
              ...door,
              surveyImageUrl,
              rawWidth: Number(door.rawWidth),
              rawHeight: Number(door.rawHeight),
              ...priceBreakdown,
              totalDoorPrice: priceBreakdown.total,
              isMeasured,
              measurementStatus: isMeasured ? 'MEASURED' : 'PENDING',
              latestSurveyQc: door.qcTickets[0] ?? null,
              surveyQcFailReason: door.qcTickets[0]?.isPassed === false ? door.qcTickets[0].failReason : null,
            }
          }),
        )
        const measuredDoors = doors.filter((door) => door.isMeasured).length

        return {
          ...project,
          doors: hideDoors ? [] : doors,
          surveyGate,
          tasks: project.tasks.map((task) => ({
            ...task,
            ...(task.taskType === TaskType.ON_SITE_INSTALLATION
              ? this.getSiteStartGate(task, project, now)
              : getStartGate(task, now)),
            ...(task.taskType === TaskType.CUT_ALUMINUM &&
              (() => {
                const progress = fabricatorProgress.get(project.id)
                const workStage = progress ? getFabricatorWorkStage(task.status, project.status, progress) : undefined
                return {
                  workStage,
                  workStageLabel: workStage ? FABRICATOR_WORK_STAGE_LABELS[workStage] : undefined,
                  workStageProgress: progress
                    ? {
                        totalProfileTypes: progress.totalProfileTypes,
                        inspectedProfileTypes: progress.inspectedProfileTypes,
                        materialQcPassedProfileTypes: progress.materialQcPassedProfileTypes,
                        materialQcRejectedProfileTypes: progress.materialQcRejectedProfileTypes,
                        totalCutItems: progress.totalCutItems,
                        cutItemsCompleted: progress.cutItemsCompleted,
                        cutItemsQcPassed: progress.cutItemsQcPassed,
                      }
                    : undefined,
                }
              })()),
            isOverdue:
              task.dueAt !== null &&
              task.dueAt.getTime() < now.getTime() &&
              task.completedAt === null &&
              task.status !== TaskStatus.DONE,
            isLateStart: isTaskLateStart(task, now),
          })),
          totalAreaM2: calculateProjectAreaM2(doors),
          totalQuoted:
            Number(project.totalQuoted) > 0
              ? Number(project.totalQuoted)
              : calculateProjectQuoted(project.doors, Number(project.unitPricePerM2) || DEFAULT_UNIT_PRICE_XINGFA_65),
          surveyProgress: {
            totalDoors: doors.length,
            measuredDoors,
            unmeasuredDoors: doors.length - measuredDoors,
            canContinueSurvey:
              userRole === UserRole.SURVEYOR &&
              project.status === ProjectStatus.SURVEYING &&
              latestSurveyTask?.status === TaskStatus.IN_PROGRESS,
            readyForTechnicalApproval:
              userRole === UserRole.SURVEYOR &&
              doors.length > 0 &&
              doors.every((door) => door.surveyQcStatus === SurveyQcStatus.APPROVED),
          },
        }
      }),
    )
  }

  async getWorkAssignments(query: QueryWorkAssignmentsDto) {
    const now = new Date()
    const where: Prisma.TaskWhereInput = {
      ...(query.projectId && { projectId: query.projectId }),
      ...(query.assignedToId && { assignedToId: query.assignedToId }),
      taskType: query.taskType
        ? { equals: query.taskType, in: [TaskType.SURVEY, TaskType.CUT_ALUMINUM, ...DOOR_TASK_TYPES] }
        : { in: [TaskType.SURVEY, TaskType.CUT_ALUMINUM, ...DOOR_TASK_TYPES] },
      ...(query.status && { status: query.status }),
      ...(query.overdueOnly && {
        AND: [{ dueAt: { lt: now } }, { completedAt: null }, { status: { not: TaskStatus.DONE } }],
      }),
    }

    const tasks = await this.prisma.task.findMany({
      where,
      include: {
        assignedTo: { select: { id: true, fullName: true, phone: true, role: true } },
        project: { select: { id: true, code: true, name: true, status: true } },
        door: { select: { id: true, code: true } },
      },
      orderBy: [{ dueAt: 'asc' }, { assignedAt: 'desc' }],
    })
    const fabricatorProgress = await this.getFabricatorStageProgress(
      tasks
        .filter((task) => task.taskType === TaskType.CUT_ALUMINUM)
        .map((task) => ({ id: task.project.id, status: task.project.status })),
    )

    return tasks.map((task) => {
      const dueAt = task.dueAt
      const isOverdue =
        dueAt !== null &&
        dueAt.getTime() < now.getTime() &&
        task.completedAt === null &&
        task.status !== TaskStatus.DONE
      // task (include) đã gồm plannedStartAt
      return {
        ...task,
        ...(task.taskType === TaskType.CUT_ALUMINUM &&
          (() => {
            const progress = fabricatorProgress.get(task.projectId)
            const workStage = progress ? getFabricatorWorkStage(task.status, task.project.status, progress) : undefined
            return {
              workStage,
              workStageLabel: workStage ? FABRICATOR_WORK_STAGE_LABELS[workStage] : undefined,
              workStageProgress: progress
                ? {
                    totalProfileTypes: progress.totalProfileTypes,
                    inspectedProfileTypes: progress.inspectedProfileTypes,
                    materialQcPassedProfileTypes: progress.materialQcPassedProfileTypes,
                    materialQcRejectedProfileTypes: progress.materialQcRejectedProfileTypes,
                    totalCutItems: progress.totalCutItems,
                    cutItemsCompleted: progress.cutItemsCompleted,
                    cutItemsQcPassed: progress.cutItemsQcPassed,
                  }
                : undefined,
            }
          })()),
        isOverdue,
        isLateStart: isTaskLateStart(task, now),
        overdueSeconds: isOverdue && dueAt ? Math.floor((now.getTime() - dueAt.getTime()) / 1000) : 0,
      }
    })
  }

  async startWorkTask(taskId: string, userId: string, userRole: UserRole, file?: QcEvidenceFile) {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        assignedToId: true,
        taskType: true,
        status: true,
        startedAt: true,
        plannedStartAt: true,
        progressImages: true,
        project: { select: { id: true, code: true, status: true, surveyScheduledAt: true, installScheduledAt: true } },
      },
    })
    if (!task) throw new NotFoundException('Không tìm thấy task')
    if (task.assignedToId !== userId) throw new ForbiddenException('Task này không được giao cho bạn.')

    const roleMatches =
      (task.taskType === TaskType.SURVEY && userRole === UserRole.SURVEYOR) ||
      (task.taskType === TaskType.CUT_ALUMINUM && userRole === UserRole.WORKSHOP_FABRICATOR) ||
      (DOOR_TASK_TYPES.includes(task.taskType) && userRole === UserRole.ON_SITE_INSTALLER)
    if (!roleMatches) throw new ForbiddenException('Vai trò của bạn không được bắt đầu loại task này.')
    if (task.status !== TaskStatus.TODO && task.status !== TaskStatus.REWORK) {
      throw new ConflictException(
        task.status === TaskStatus.IN_PROGRESS
          ? 'Task này đang ở trạng thái IN_PROGRESS (đã được bắt đầu trước đó rồi).'
          : `Task không ở trạng thái có thể bắt đầu (hiện tại: ${task.status}).`,
      )
    }

    // Task khảo sát cũ chưa có plannedStartAt thì lấy theo ngày hẹn đo của dự án
    const gateTask = {
      status: task.status,
      taskType: task.taskType,
      plannedStartAt:
        task.taskType === TaskType.ON_SITE_INSTALLATION
          ? // Thi công: khóa theo NGÀY HẸN THI CÔNG của dự án (00:00 giờ VN), không theo giờ từng bộ cửa
            (task.project.installScheduledAt ?? task.plannedStartAt)
          : (task.plannedStartAt ?? (task.taskType === TaskType.SURVEY ? task.project.surveyScheduledAt : null)),
    }
    const gate = getStartGate(gateTask)
    if (gate.isBeforeStartDay && gateTask.plannedStartAt) {
      throw new BadRequestException(
        `Chưa tới ngày hẹn (${fmtVn(gateTask.plannedStartAt)}), bạn chưa nhận được task này.`,
      )
    }
    if (task.taskType !== TaskType.ON_SITE_INSTALLATION && !gate.canStartNow && gateTask.plannedStartAt) {
      throw new BadRequestException(
        `Chưa đến giờ hẹn (${fmtVn(gateTask.plannedStartAt)}), bạn chỉ bắt đầu được khi tới giờ.`,
      )
    }
    if (task.taskType === TaskType.SURVEY && task.project.status !== ProjectStatus.SURVEYING) {
      throw new BadRequestException('Chỉ bắt đầu khảo sát khi dự án đang ở SURVEYING.')
    }
    if (!file) {
      if (task.taskType === TaskType.SURVEY) {
        throw new BadRequestException('Thợ đo phải gửi ảnh hiện trường khi bắt đầu task khảo sát.')
      }
      if (task.taskType === TaskType.CUT_ALUMINUM) {
        throw new BadRequestException(
          'Thợ cắt phải gửi ảnh minh chứng trước khi bắt đầu công việc kiểm định & cắt nhôm.',
        )
      }
      throw new BadRequestException('Thợ lắp phải gửi ảnh hiện trường/minh chứng trước khi bắt đầu công việc.')
    }
    if (task.taskType === TaskType.FRAME_ASSEMBLY && task.project.status !== ProjectStatus.MANUFACTURING) {
      throw new BadRequestException('Chỉ bắt đầu lắp khung khi dự án đang ở MANUFACTURING.')
    }
    if (
      task.taskType === TaskType.ON_SITE_INSTALLATION &&
      task.project.status !== ProjectStatus.READY_TO_SHIP &&
      task.project.status !== ProjectStatus.INSTALLING
    ) {
      throw new BadRequestException(
        'Chỉ bắt đầu thi công khi dự án đã xong xưởng (READY_TO_SHIP) hoặc đang INSTALLING.',
      )
    }
    if (task.taskType === TaskType.HANDOVER_CLEANING && !CLEANING_PROJECT_STATUSES.includes(task.project.status)) {
      throw new BadRequestException(
        `Chỉ bắt đầu vệ sinh bàn giao khi dự án đang ở ${CLEANING_PROJECT_STATUSES.join(' / ')}.`,
      )
    }

    // REWORK bắt đầu lại: mở phiên mới (startedAt = bây giờ), durationSeconds giữ nguyên để cộng dồn khi hoàn thành
    const startedAt = task.status === TaskStatus.REWORK ? new Date() : (task.startedAt ?? new Date())
    const startEvidenceCategory: Record<TaskType, QcEvidenceCategory> = {
      [TaskType.SURVEY]: QcEvidenceCategory.SURVEY,
      [TaskType.CUT_ALUMINUM]: QcEvidenceCategory.CUTTING,
      [TaskType.FRAME_ASSEMBLY]: QcEvidenceCategory.FRAME_INSTALLATION,
      [TaskType.ON_SITE_INSTALLATION]: QcEvidenceCategory.ON_SITE_INSTALLATION,
      [TaskType.HANDOVER_CLEANING]: QcEvidenceCategory.FINAL_HANDOVER,
    }
    const startEvidence = await this.evidenceStorage.upload(
      task.project.id,
      startEvidenceCategory[task.taskType],
      file,
      userId,
    )
    const previousProgressImages = Array.isArray(task.progressImages)
      ? task.progressImages.filter((image): image is string => typeof image === 'string')
      : []
    const updated = await this.prisma.task.updateMany({
      where: {
        id: taskId,
        assignedToId: userId,
        status: task.status,
        startedAt: task.startedAt,
      },
      data: {
        status: TaskStatus.IN_PROGRESS,
        startedAt,
        progressImages: [...previousProgressImages, startEvidence.key],
      },
    })
    if (updated.count !== 1) {
      throw new ConflictException('Task vừa được cập nhật; hãy tải lại danh sách công việc.')
    }

    // Thợ thi công đầu tiên bắt đầu: dự án tự chuyển READY_TO_SHIP -> INSTALLING
    if (task.taskType === TaskType.ON_SITE_INSTALLATION && task.project.status === ProjectStatus.READY_TO_SHIP) {
      const moved = await this.prisma.project.updateMany({
        where: { id: task.project.id, status: ProjectStatus.READY_TO_SHIP },
        data: { status: ProjectStatus.INSTALLING },
      })
      if (moved.count === 1) {
        await this.prisma.auditLog.create({
          data: {
            userId,
            action: 'TRANSITION_TO_INSTALLING',
            targetEntity: 'Project',
            targetId: task.project.id,
            metaData: { trigger: 'INSTALLER_STARTED_SITE_TASK', taskId, projectCode: task.project.code },
          },
        })
        void this.notificationsService
          ?.notifyProjectStatusChanged({
            projectCode: task.project.code,
            projectId: task.project.id,
            nextStatus: ProjectStatus.INSTALLING,
            installerIds: undefined,
          })
          .catch(() => undefined)
      }
    }
    return this.prisma.task.findUnique({ where: { id: taskId } })
  }

  /**
   * [CHỦ XƯỞNG] Xem trạng thái project, số đo và giá từng cửa, cùng tổng giá project
   */
  async findOne(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: {
        id: true,
        code: true,
        name: true,
        clientName: true,
        clientPhone: true,
        clientAddress: true,
        aluminumColor: true,
        surveyScheduledAt: true,
        installScheduledAt: true,
        expectedDeliveryAt: true,
        system: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        totalAreaM2: true,
        totalQuoted: true,
        unitPricePerM2: true,
        subtotalQuoted: true,
        discountType: true,
        discountValue: true,
        discountAmount: true,
        discountReason: true,
        discountNote: true,
        discountAppliedAt: true,
        discountAppliedById: true,
        depositPaid: true,
        customerConfirmationPendingDepositPaid: true,
        hasFixedInstallTime: true,
        isUrgent: true,
        manufacturingDeadline: true,
        surveyQcId: true,
        productionQcId: true,
        installQcId: true,
        productionAssignmentReport: true,
        installAssignmentReport: true,
        assignedTo: {
          select: {
            id: true,
            fullName: true,
            phone: true,
            role: true,
          },
        },
        assignedFabricator: {
          select: { id: true, fullName: true, phone: true, role: true },
        },
        assignedInstallers: {
          select: { id: true, fullName: true, phone: true, role: true },
          orderBy: { fullName: 'asc' },
        },
        doors: {
          select: {
            id: true,
            code: true,
            doorType: true,
            rawWidth: true,
            rawHeight: true,
            glassWidthTheory: true,
            glassHeightTheory: true,
            quantity: true,
            componentMeasurements: true,
            componentPanels: true,
            numPanels: true,
            system: true,
            glassType: true,
            systemNameSnapshot: true,
            aluminumColor: true,
            glassNameSnapshot: true,
            framePriceSnapshot: true,
            glassPriceSnapshot: true,
            variantRule: {
              select: {
                variantKey: true,
                name: true,
                ruleDescription: true,
                requiresMullionDimension: true,
                components: true,
              },
            },
          },
          orderBy: { code: 'asc' },
        },
      },
    })

    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    const unitPricePerM2 = Number(project.unitPricePerM2) || DEFAULT_UNIT_PRICE_XINGFA_65
    const status = project.status
    const totalAreaM2 = calculateProjectAreaM2(project.doors)
    const calculatedTotalProjectPrice = calculateProjectQuoted(project.doors, unitPricePerM2)
    const storedDiscountAmount = Number(project.discountAmount) || 0
    const hasDiscount = storedDiscountAmount > 0 || project.discountType !== null

    // Giá gốc dự toán chuẩn xác = Tổng tiền khung + Tổng tiền kính của mọi bộ cửa
    const trueSubtotal = calculatedTotalProjectPrice

    let effectiveTotalQuoted = Number(project.totalQuoted)
    let effectiveDiscountAmount = storedDiscountAmount

    if (hasDiscount) {
      if (project.discountType === DiscountType.PERCENTAGE) {
        effectiveDiscountAmount = Math.round(trueSubtotal * (Number(project.discountValue) / 100))
      } else {
        effectiveDiscountAmount =
          Number(project.discountValue) > 0 ? Number(project.discountValue) : storedDiscountAmount
      }
      effectiveTotalQuoted = Math.max(0, trueSubtotal - effectiveDiscountAmount)
    } else {
      effectiveTotalQuoted = effectiveTotalQuoted > 0 ? effectiveTotalQuoted : trueSubtotal
    }

    const depositPaid = Number(project.depositPaid) || 0
    const pendingDepositPaid =
      project.customerConfirmationPendingDepositPaid != null
        ? Number(project.customerConfirmationPendingDepositPaid)
        : null
    const effectiveDeposit = depositPaid > 0 ? depositPaid : (pendingDepositPaid ?? 0)
    const remainingAmount =
      project.status === ProjectStatus.HANDED_OVER ? 0 : Math.max(0, effectiveTotalQuoted - effectiveDeposit)

    if (
      (project.status === ProjectStatus.SURVEYING || project.status === ProjectStatus.QUOTED) &&
      (status !== project.status ||
        Number(project.totalAreaM2) !== totalAreaM2 ||
        Number(project.subtotalQuoted) !== trueSubtotal ||
        Number(project.totalQuoted) !== effectiveTotalQuoted ||
        (hasDiscount && storedDiscountAmount !== effectiveDiscountAmount))
    ) {
      await this.prisma.project.update({
        where: { id: project.id },
        data: {
          status,
          totalAreaM2: new Decimal(totalAreaM2),
          subtotalQuoted: new Decimal(trueSubtotal),
          totalQuoted: new Decimal(effectiveTotalQuoted),
          ...(hasDiscount && {
            discountAmount: new Decimal(effectiveDiscountAmount),
          }),
        },
      })
    }
    const doors = project.doors.map((door) => {
      const areaM2PerDoor = calculateDoorAreaM2(door)
      const priceBreakdown = calculateDoorPriceBreakdown(door, unitPricePerM2)
      const storedMeasurements: unknown = door.componentMeasurements
      const componentMeasurements: unknown[] = Array.isArray(storedMeasurements)
        ? storedMeasurements.map((measurement: unknown) => measurement)
        : []
      const glassMeasurements =
        componentMeasurements.length > 0
          ? componentMeasurements.map((measurement) => {
              const item = measurement as {
                position?: string
                doorType?: string
                rawWidth?: number
                rawHeight?: number
                glassWidthTheory?: number
                glassHeightTheory?: number
              }
              return {
                position: item.position,
                doorType: item.doorType,
                rawWidthMm: item.rawWidth ?? 0,
                rawHeightMm: item.rawHeight ?? 0,
                glassWidthMm: item.glassWidthTheory ?? 0,
                glassHeightMm: item.glassHeightTheory ?? 0,
              }
            })
          : [
              {
                position: 'SINGLE',
                doorType: door.doorType,
                rawWidthMm: Number(door.rawWidth),
                rawHeightMm: Number(door.rawHeight),
                glassWidthMm: Number(door.glassWidthTheory),
                glassHeightMm: Number(door.glassHeightTheory),
              },
            ]

      return {
        id: door.id,
        code: door.code,
        doorType: door.doorType,
        quantity: door.quantity,
        system: door.system,
        systemName: door.systemNameSnapshot,
        aluminumColor: door.aluminumColor,
        glassType: door.glassType,
        glassName: door.glassNameSnapshot,
        rawWidthMm: Number(door.rawWidth),
        rawHeightMm: Number(door.rawHeight),
        glassMeasurements,
        areaM2PerDoor,
        ...priceBreakdown,
        totalDoorPrice: priceBreakdown.total,
        variant: door.variantRule
          ? {
              variantKey: door.variantRule.variantKey,
              name: door.variantRule.name,
              ruleDescription: door.variantRule.ruleDescription,
              requiresMullionDimension: door.variantRule.requiresMullionDimension,
              components: door.variantRule.components,
            }
          : null,
      }
    })

    return {
      id: project.id,
      code: project.code,
      name: project.name,
      clientName: project.clientName,
      clientPhone: project.clientPhone,
      clientAddress: project.clientAddress,
      aluminumColor: project.aluminumColor,
      surveyScheduledAt: project.surveyScheduledAt,
      installScheduledAt: project.installScheduledAt,
      expectedDeliveryAt: project.expectedDeliveryAt,
      system: project.system,
      status,
      assignedSurveyor: project.assignedTo,
      assignedFabricator: project.assignedFabricator,
      assignedInstallers: project.assignedInstallers,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
      doors,
      totalAreaM2,
      unitPricePerM2,
      subtotalQuoted: trueSubtotal,
      discountType: project.discountType,
      discountValue: Number(project.discountValue) || 0,
      discountAmount: effectiveDiscountAmount,
      discountReason: project.discountReason,
      discountNote: project.discountNote,
      discountAppliedAt: project.discountAppliedAt,
      discountAppliedById: project.discountAppliedById,
      totalQuoted: effectiveTotalQuoted,
      depositPaid,
      pendingDepositPaid,
      remainingAmount,
      hasFixedInstallTime: project.hasFixedInstallTime,
      isUrgent: project.isUrgent,
      manufacturingDeadline: project.manufacturingDeadline,
      surveyQcId: project.surveyQcId,
      productionQcId: project.productionQcId,
      installQcId: project.installQcId,
      productionAssignmentReport: project.productionAssignmentReport,
      installAssignmentReport: project.installAssignmentReport,
    }
  }

  /**
   * [CHỦ XƯỞNG] Giao việc cho thợ đo & Lưu cấu hình hệ nhôm, giá tiền cho công trình
   */ async assignSurveyor(id: string, dto: AssignSurveyorDto, shopOwnerId: string) {
    const hasDuration = dto.durationHours !== undefined || dto.durationMinutes !== undefined
    const durationMinutes = hasDuration
      ? getAssignmentDurationMinutes(dto)
      : ((await this.surveyAssignment?.getSlotLockMinutes()) ?? 180)

    const project = await this.prisma.project.findUnique({
      where: { id },
    })

    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    if (!SURVEY_ASSIGNABLE_STATUSES.includes(project.status)) {
      throw new BadRequestException('Công trình đã duyệt sản xuất, không thể thay đổi thông tin phân công!')
    }

    // Mốc thời gian sau khi gộp với dữ liệu hiện có; kiểm tra thứ tự khi có mốc nào được gửi lên
    const nextSchedule: ProjectSchedule = {
      createdAt: project.createdAt,
      surveyScheduledAt: dto.surveyScheduledAt ? new Date(dto.surveyScheduledAt) : project.surveyScheduledAt,
      installScheduledAt: dto.installScheduledAt ? new Date(dto.installScheduledAt) : project.installScheduledAt,
      expectedDeliveryAt: dto.expectedDeliveryAt ? new Date(dto.expectedDeliveryAt) : project.expectedDeliveryAt,
    }
    if (dto.surveyScheduledAt || dto.installScheduledAt || dto.expectedDeliveryAt) {
      assertScheduleChain(nextSchedule)
    }
    // Task khảo sát bắt đầu theo ngày hẹn đo (nếu còn ở tương lai), ngược lại bắt đầu ngay
    const plannedStartAt = this.resolvePlannedStart(undefined, new Date(), nextSchedule.surveyScheduledAt)

    // 1. Kiểm tra tài khoản thợ đo
    const surveyor = await this.prisma.user.findFirst({
      where: { id: dto.surveyorId, role: UserRole.SURVEYOR, isActive: true },
    })

    if (!surveyor) {
      throw new BadRequestException('Thợ đo không tồn tại hoặc tài khoản đang bị vô hiệu hóa')
    }
    if (dto.surveyQcId) {
      const qc = await this.prisma.user.findFirst({
        where: { id: dto.surveyQcId, role: UserRole.QC_INSPECTOR, isActive: true },
        select: { id: true },
      })
      if (!qc) {
        throw new BadRequestException('QC không tồn tại, không hoạt động hoặc không có role QC_INSPECTOR.')
      }
      //  QC được chọn không được có ca đo khác trùng giờ
      const qcSurveyAt = nextSchedule.surveyScheduledAt ?? plannedStartAt
      if (this.surveyAssignment && dto.surveyQcId !== project.surveyQcId) {
        await this.surveyAssignment.assertQcFreeForSurvey(dto.surveyQcId, qcSurveyAt, id)
      }
    }

    // Project-level system is only a legacy/default hint; each actual Door has its own system.
    let finalSystemName: string | undefined
    let finalGlassType: string | undefined
    let finalUnitPrice: number | undefined
    let finalConfig: Prisma.InputJsonValue | undefined

    if (dto.system === AluminumSystem.OTHER_SYSTEM) {
      // Trường hợp 2: OTHER_SYSTEM -> Bắt buộc kiểm tra đầy đủ các trường
      if (!dto.customSystemName || dto.customSystemName.trim() === '') {
        throw new BadRequestException(
          'Khi system là OTHER_SYSTEM, bắt buộc phải truyền tên loại nhôm (customSystemName)!',
        )
      }

      if (!dto.glassType) {
        throw new BadRequestException('Khi system là OTHER_SYSTEM, bắt buộc phải truyền loại kính (glassType)!')
      }

      if (!dto.unitPricePerM2 || dto.unitPricePerM2 <= 0) {
        throw new BadRequestException(
          'Khi system là OTHER_SYSTEM, bắt buộc phải truyền đơn giá theo m2 (unitPricePerM2)!',
        )
      }

      const formula = dto.customFormula
      const hasDoor = formula?.casementDoor && (formula.casementDoor.singlePanel || formula.casementDoor.doublePanel)
      const hasWindow =
        formula?.casementWindow && (formula.casementWindow.singlePanel || formula.casementWindow.doublePanel)
      const hasFix =
        formula?.fixedWindow && formula.fixedWindow.glassWidthDeduction && formula.fixedWindow.glassHeightDeduction

      if (!formula || (!hasDoor && !hasWindow && !hasFix)) {
        throw new BadRequestException(
          'Khi system là OTHER_SYSTEM, customFormula bắt buộc phải truyền ít nhất 1 loại công thức (casementDoor, casementWindow hoặc fixedWindow)!',
        )
      }

      const glassCatalog = await this.prisma.glassTypeCatalog.findUnique({ where: { glassType: dto.glassType } })
      if (!glassCatalog?.isActive) {
        throw new BadRequestException('Loại kính đã chọn chưa được bật trong danh mục giá.')
      }

      finalSystemName = dto.customSystemName.trim()
      finalGlassType = dto.glassType
      finalUnitPrice = dto.unitPricePerM2
      finalConfig = dto.customFormula as Prisma.InputJsonValue
    } else if (dto.system !== undefined) {
      const systemCatalog = await this.prisma.aluminumSystemCatalog.findUnique({ where: { system: dto.system } })
      if (!systemCatalog?.isActive) {
        throw new BadRequestException(`Hệ nhôm ${dto.system} chưa được bật trong danh mục.`)
      }
      finalSystemName = systemCatalog.name
      finalGlassType = dto.glassType ?? systemCatalog.defaultGlassType
      const glassCatalog = await this.prisma.glassTypeCatalog.findUnique({
        where: { glassType: finalGlassType },
      })
      if (!glassCatalog?.isActive) {
        throw new BadRequestException(`Loại kính ${finalGlassType} chưa được bật trong danh mục giá.`)
      }
      finalUnitPrice = Number(systemCatalog.framePricePerM2)
      finalConfig = systemCatalog.calculationFormula
    }

    const assignmentResult = await this.prisma.$transaction(
      async (tx) => {
        const currentProject = await tx.project.findUnique({
          where: { id },
          select: { id: true, status: true },
        })
        if (!currentProject || !SURVEY_ASSIGNABLE_STATUSES.includes(currentProject.status)) {
          throw new ConflictException('Trạng thái project vừa thay đổi; hãy tải lại trước khi phân công.')
        }

        const workTask = await this.assignOrReassignTask(tx, {
          projectId: id,
          taskType: TaskType.SURVEY,
          assignedToId: surveyor.id,
          durationMinutes,
          assignedById: shopOwnerId,
          plannedStartAt,
          maxDueAt: nextSchedule.installScheduledAt,
          maxDueLabel: 'ngày hẹn thi công',
        })
        const updated = await tx.project.update({
          where: { id },
          data: {
            assignedToId: surveyor.id,
            surveyorConflict: false,
            ...(dto.surveyQcId !== undefined && { surveyQcId: dto.surveyQcId }),
            ...(currentProject.status === ProjectStatus.PENDING && { status: ProjectStatus.SURVEYING }),
            ...(dto.clientName !== undefined && { clientName: dto.clientName }),
            ...(dto.clientPhone !== undefined && { clientPhone: dto.clientPhone }),
            ...(dto.clientAddress !== undefined && { clientAddress: dto.clientAddress }),
            ...(dto.system !== undefined && {
              system: dto.system,
              customSystemName: finalSystemName,
              glassType: finalGlassType,
              unitPricePerM2: finalUnitPrice === undefined ? undefined : new Decimal(finalUnitPrice),
              customConfig: finalConfig,
            }),
            ...(dto.aluminumColor !== undefined && { aluminumColor: dto.aluminumColor.trim() || null }),
            ...(dto.surveyScheduledAt !== undefined && { surveyScheduledAt: new Date(dto.surveyScheduledAt) }),
            ...(dto.installScheduledAt !== undefined && { installScheduledAt: new Date(dto.installScheduledAt) }),
            ...(dto.expectedDeliveryAt !== undefined && {
              expectedDeliveryAt: new Date(dto.expectedDeliveryAt),
            }),
          },
          include: {
            assignedTo: {
              select: { id: true, fullName: true, phone: true, role: true },
            },
          },
        })

        await tx.auditLog.create({
          data: {
            userId: shopOwnerId,
            action: 'ASSIGN_SURVEYOR_WITH_SYSTEM_CONFIG',
            targetEntity: 'Project',
            targetId: id,
            metaData: {
              surveyorId: surveyor.id,
              surveyorName: surveyor.fullName,
              surveyorPhone: surveyor.phone,
              previousSurveyorId: project.assignedToId,
              previousQcId: project.surveyQcId,
              surveyQcId: dto.surveyQcId !== undefined ? dto.surveyQcId : project.surveyQcId,
              surveyAt: (nextSchedule.surveyScheduledAt ?? plannedStartAt).toISOString(),
              ...(dto.clientPhone !== undefined && { clientPhone: dto.clientPhone }),
              ...(dto.clientAddress !== undefined && { clientAddress: dto.clientAddress }),
              ...(dto.system !== undefined && {
                system: dto.system,
                systemName: finalSystemName,
                glassType: finalGlassType,
                unitPricePerM2: finalUnitPrice,
              }),
              ...(dto.aluminumColor !== undefined && { aluminumColor: dto.aluminumColor }),
              ...(dto.surveyScheduledAt !== undefined && { surveyScheduledAt: dto.surveyScheduledAt }),
              ...(dto.installScheduledAt !== undefined && { installScheduledAt: dto.installScheduledAt }),
              ...(dto.expectedDeliveryAt !== undefined && { expectedDeliveryAt: dto.expectedDeliveryAt }),
              plannedStartAt: plannedStartAt.toISOString(),
              durationHours: durationMinutes / 60,
              durationMinutes,
            },
          },
        })

        return { project: updated, workTask }
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )

    //  Chỉ báo khi người thật sự thay đổi (tránh báo trùng khi chỉ sửa thông tin khác)
    if (dto.surveyorId !== project.assignedToId) {
      void this.notificationsService
        ?.notifyProjectAssigned({
          userId: dto.surveyorId,
          role: UserRole.SURVEYOR,
          projectCode: project.code,
          projectId: id,
        })
        .catch(() => undefined)
    }
    if (dto.surveyQcId && dto.surveyQcId !== project.surveyQcId) {
      void this.notificationsService
        ?.notifyProjectAssigned({
          userId: dto.surveyQcId,
          role: UserRole.QC_INSPECTOR,
          projectCode: project.code,
          projectId: id,
        })
        .catch(() => undefined)
    }

    //  Trả lịch hẹn đã ghi nhận để FE hiện cho chủ xưởng
    const appointmentAt = nextSchedule.surveyScheduledAt ?? plannedStartAt
    return {
      message: 'Phân công thợ đo và cấu hình hệ nhôm công trình thành công',
      project: assignmentResult.project,
      workTask: assignmentResult.workTask,
      appointment: {
        surveyScheduledAt: appointmentAt,
        surveyorId: dto.surveyorId,
        surveyQcId: dto.surveyQcId !== undefined ? dto.surveyQcId : project.surveyQcId,
        note: 'Lịch hẹn đã ghi nhận. Thợ đo, QC và chủ xưởng xem tại GET /survey-assignment/my-appointments.',
      },
    }
  }

  async requestAdditionalDoorSurvey(id: string, dto: RequestAdditionalDoorSurveyDto, shopOwnerId: string) {
    const durationMinutes = getAssignmentDurationMinutes(dto)
    const plannedStartAt = this.resolvePlannedStart(dto.plannedStartAt, new Date())
    const surveyor = await this.prisma.user.findFirst({
      where: { id: dto.surveyorId, role: UserRole.SURVEYOR, isActive: true },
      select: { id: true },
    })
    if (!surveyor) {
      throw new BadRequestException('Thợ đo không tồn tại hoặc tài khoản đang bị vô hiệu hóa.')
    }

    const result = await this.prisma.$transaction(
      async (tx) => {
        const project = await tx.project.findUnique({
          where: { id },
          select: { id: true, code: true, status: true, assignedToId: true, installScheduledAt: true },
        })
        if (!project) {
          throw new NotFoundException('Không tìm thấy hồ sơ công trình')
        }
        if (project.status !== ProjectStatus.QUOTED) {
          throw new BadRequestException('Chỉ giao khảo sát bổ sung khi project đang ở trạng thái QUOTED.')
        }

        const assignedAt = new Date()
        const dueAt = new Date(plannedStartAt.getTime() + durationMinutes * 60 * 1000)

        this.assertDueWithinLimit(dueAt, project.installScheduledAt, 'ngày hẹn thi công')
        await this.assertWorkerFree(tx, {
          workerId: surveyor.id,
          projectId: id,
          taskType: TaskType.SURVEY,
          start: plannedStartAt,
          end: dueAt,
        })

        const workTask = await tx.task.create({
          data: {
            projectId: id,
            assignedToId: surveyor.id,
            taskType: TaskType.SURVEY,
            status: TaskStatus.TODO,
            assignedAt,
            plannedStartAt,
            dueAt,
          },
        })
        const updated = await tx.project.updateMany({
          where: { id, status: ProjectStatus.QUOTED },
          data: {
            assignedToId: surveyor.id,
            status: ProjectStatus.SURVEYING,
            totalAreaM2: new Decimal(0),
            totalQuoted: new Decimal(0),
          },
        })
        if (updated.count !== 1) {
          throw new ConflictException('Trạng thái project vừa thay đổi; hãy tải lại trước khi giao khảo sát.')
        }

        await tx.auditLog.create({
          data: {
            userId: shopOwnerId,
            action: 'REQUEST_ADDITIONAL_DOOR_SURVEY',
            targetEntity: 'Project',
            targetId: id,
            metaData: {
              projectCode: project.code,
              previousAssignedToId: project.assignedToId,
              assignedToId: surveyor.id,
              taskId: workTask.id,
              plannedStartAt: plannedStartAt.toISOString(),
              dueAt: dueAt.toISOString(),
            },
          },
        })

        return { workTask, projectCode: project.code }
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )

    void this.notificationsService
      ?.notifyProjectAssigned({
        userId: surveyor.id,
        role: UserRole.SURVEYOR,
        projectCode: result.projectCode,
        projectId: id,
      })
      .catch(() => undefined)

    return {
      message: 'Đã giao khảo sát bổ sung; project chuyển về SURVEYING để cập nhật bộ cửa và số đo.',
      projectId: id,
      status: ProjectStatus.SURVEYING,
      workTask: result.workTask,
    }
  }

  /**
   * [CHỦ XƯỞNG] Giao một dự án cho một thợ cắt.
   * Cho phép từ QUOTED (thợ cắt kiểm tra cây nhôm trong kho, nhập phần hỏng theo từng loại cây
   * trước khi chủ xưởng chốt) đến PRODUCTION_CONFIRMED (cắt).
   */
  async assignFabricator(id: string, dto: AssignFabricatorDto, shopOwnerId: string) {
    const durationMinutes = getAssignmentDurationMinutes(dto)
    const plannedStartAt = this.resolvePlannedStart(dto.plannedStartAt, new Date())
    const result = await this.prisma.$transaction(
      async (tx) => {
        const project = await tx.project.findUnique({
          where: { id },
          select: { id: true, code: true, status: true },
        })

        if (!project) {
          throw new NotFoundException('Không tìm thấy hồ sơ công trình')
        }

        if (!FABRICATOR_ASSIGNABLE_STATUSES.includes(project.status)) {
          throw new BadRequestException('Chỉ được giao thợ cắt khi dự án ở trạng thái MANUFACTURING.')
        }

        const [doorCount, unapprovedDoorCount] = await Promise.all([
          tx.door.count({ where: { projectId: id } }),
          tx.door.count({
            where: { projectId: id, surveyQcStatus: { not: SurveyQcStatus.APPROVED } },
          }),
        ])
        if (doorCount === 0 || unapprovedDoorCount > 0) {
          throw new BadRequestException('Chưa thể giao thợ cắt: tất cả bộ cửa phải được QC số đo duyệt đạt trước.')
        }

        const fabricator = await tx.user.findFirst({
          where: { id: dto.fabricatorId, role: UserRole.WORKSHOP_FABRICATOR, isActive: true },
          select: { id: true, fullName: true, phone: true, role: true },
        })

        if (!fabricator) {
          throw new BadRequestException(
            'Thợ cắt không tồn tại, không hoạt động hoặc không có role WORKSHOP_FABRICATOR.',
          )
        }

        const workTask = await this.assignOrReassignTask(tx, {
          projectId: id,
          taskType: TaskType.CUT_ALUMINUM,
          assignedToId: fabricator.id,
          durationMinutes,
          assignedById: shopOwnerId,
          plannedStartAt,
        })

        const updatedProject = await tx.project.update({
          where: { id },
          data: { assignedFabricatorId: fabricator.id },
          select: {
            id: true,
            code: true,
            status: true,
            assignedFabricator: {
              select: { id: true, fullName: true, phone: true, role: true },
            },
          },
        })

        await tx.auditLog.create({
          data: {
            userId: shopOwnerId,
            action: 'ASSIGN_PROJECT_FABRICATOR',
            targetEntity: 'Project',
            targetId: id,
            metaData: {
              fabricatorId: fabricator.id,
              fabricatorName: fabricator.fullName,
              projectStatus: project.status,
              plannedStartAt: plannedStartAt.toISOString(),
              durationHours: durationMinutes / 60,
              durationMinutes,
            },
          },
        })

        return { message: 'Đã giao dự án cho thợ cắt', project: updatedProject, workTask }
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )

    void this.notificationsService
      ?.notifyProjectAssigned({
        userId: dto.fabricatorId,
        role: UserRole.WORKSHOP_FABRICATOR,
        projectCode: result.project.code,
        projectId: id,
      })
      .catch(() => undefined)

    return result
  }

  /**
   * [CHỦ XƯỞNG] Chốt đơn giá riêng cho dự án sau khi khảo sát hoàn tất.
   */
  async updateUnitPrice(id: string, dto: UpdateProjectUnitPriceDto, shopOwnerId: string) {
    return this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({
        where: { id },
        select: {
          id: true,
          status: true,
          unitPricePerM2: true,
          doors: {
            select: {
              rawWidth: true,
              rawHeight: true,
              componentMeasurements: true,
              framePriceSnapshot: true,
              glassPriceSnapshot: true,
              quantity: true,
              surveyQcStatus: true,
              variantRule: {
                select: {
                  requiresMullionDimension: true,
                  components: true,
                },
              },
            },
          },
        },
      })

      if (!project) {
        throw new NotFoundException('Không tìm thấy hồ sơ công trình')
      }

      if (project.status !== ProjectStatus.QUOTED) {
        throw new BadRequestException(
          'Chỉ được điều chỉnh đơn giá sau khi toàn bộ bộ cửa đã khảo sát và dự án ở trạng thái QUOTED.',
        )
      }

      if (
        project.doors.some(
          (door) =>
            (door.framePriceSnapshot !== null && door.framePriceSnapshot !== undefined) ||
            (door.glassPriceSnapshot !== null && door.glassPriceSnapshot !== undefined),
        )
      ) {
        throw new BadRequestException(
          'Project này dùng giá riêng theo hệ nhôm và loại kính của từng bộ cửa. Hãy cập nhật danh mục giá tương ứng; API đơn giá chung của project chỉ hỗ trợ dữ liệu cũ.',
        )
      }

      if (project.doors.length === 0 || project.doors.some((door) => door.surveyQcStatus !== SurveyQcStatus.APPROVED)) {
        throw new BadRequestException('Không thể chốt đơn giá khi còn bộ cửa chưa được QC số đo duyệt đạt.')
      }

      const totalAreaM2 = calculateProjectAreaM2(project.doors)
      const totalQuoted = calculateProjectQuoted(project.doors, dto.unitPricePerM2)
      const oldUnitPricePerM2 = Number(project.unitPricePerM2)

      const updatedProject = await tx.project.update({
        where: { id },
        data: {
          unitPricePerM2: new Decimal(dto.unitPricePerM2),
          totalAreaM2: new Decimal(totalAreaM2),
          totalQuoted: new Decimal(totalQuoted),
        },
        select: {
          id: true,
          code: true,
          status: true,
          unitPricePerM2: true,
          totalAreaM2: true,
          totalQuoted: true,
        },
      })

      await tx.auditLog.create({
        data: {
          userId: shopOwnerId,
          action: 'UPDATE_PROJECT_UNIT_PRICE',
          targetEntity: 'Project',
          targetId: id,
          metaData: {
            oldUnitPricePerM2,
            newUnitPricePerM2: dto.unitPricePerM2,
            totalAreaM2,
            totalQuoted,
          },
        },
      })

      return {
        message: 'Đã cập nhật đơn giá và tính lại báo giá cho dự án',
        project: {
          ...updatedProject,
          unitPricePerM2: Number(updatedProject.unitPricePerM2),
          totalAreaM2: Number(updatedProject.totalAreaM2),
          totalQuoted: Number(updatedProject.totalQuoted),
        },
      }
    })
  }

  /**
   * [CHỦ XƯỞNG] Điều chỉnh tổng giá tiền (totalQuoted) cuối cùng cho dự án sau khi đã chạy giá.
   */
  async updateTotalPrice(id: string, dto: UpdateProjectTotalPriceDto, shopOwnerId: string) {
    const rawTotalQuoted = dto.totalPrice ?? dto.totalQuoted
    if (
      rawTotalQuoted === undefined ||
      rawTotalQuoted === null ||
      Number.isNaN(Number(rawTotalQuoted)) ||
      Number(rawTotalQuoted) <= 0
    ) {
      throw new BadRequestException('Vui lòng cung cấp totalPrice hoặc totalQuoted hợp lệ lớn hơn 0.')
    }
    const newTotalQuoted = Number(rawTotalQuoted)

    return this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({
        where: { id },
        select: {
          id: true,
          status: true,
          unitPricePerM2: true,
          subtotalQuoted: true,
          totalQuoted: true,
          doors: {
            select: {
              rawWidth: true,
              rawHeight: true,
              quantity: true,
              componentMeasurements: true,
              componentPanels: true,
              numPanels: true,
              framePriceSnapshot: true,
              glassPriceSnapshot: true,
              glassWidthTheory: true,
              glassHeightTheory: true,
              surveyQcStatus: true,
              variantRule: {
                select: {
                  requiresMullionDimension: true,
                  components: true,
                },
              },
            },
          },
        },
      })

      if (!project) {
        throw new NotFoundException('Không tìm thấy hồ sơ công trình')
      }

      if (project.status !== ProjectStatus.QUOTED) {
        throw new BadRequestException(
          'Chỉ được điều chỉnh tổng giá tiền sau khi toàn bộ bộ cửa đã khảo sát và dự án ở trạng thái QUOTED.',
        )
      }

      if (project.doors.length === 0 || project.doors.some((door) => door.surveyQcStatus !== SurveyQcStatus.APPROVED)) {
        throw new BadRequestException('Không thể chốt tổng giá tiền khi còn bộ cửa chưa được QC số đo duyệt đạt.')
      }

      const totalAreaM2 = calculateProjectAreaM2(project.doors)
      const oldTotalQuoted = Number(project.totalQuoted)
      const oldUnitPricePerM2 = Number(project.unitPricePerM2)

      // Giá gốc dự toán = Tổng tiền khung + Tổng tiền kính của toàn bộ các bộ cửa
      const baseSubtotal = calculateProjectQuoted(project.doors, oldUnitPricePerM2)

      let discountAmount = 0
      let discountType: DiscountType | null = null
      let discountValue = 0

      if (newTotalQuoted < baseSubtotal) {
        discountAmount = baseSubtotal - newTotalQuoted
        discountType = DiscountType.FIXED_AMOUNT
        discountValue = discountAmount
      }

      // Tự động tính lại đơn giá m² và làm tròn lên (Math.ceil) theo yêu cầu
      const newUnitPricePerM2 = totalAreaM2 > 0 ? Math.ceil(newTotalQuoted / totalAreaM2) : oldUnitPricePerM2

      const updatedProject = await tx.project.update({
        where: { id },
        data: {
          unitPricePerM2: new Decimal(newUnitPricePerM2),
          totalAreaM2: new Decimal(totalAreaM2),
          subtotalQuoted: new Decimal(baseSubtotal),
          discountType,
          discountValue: new Decimal(discountValue),
          discountAmount: new Decimal(discountAmount),
          discountReason: dto.reason?.trim() || (discountAmount > 0 ? 'Điều chỉnh tổng giá trực tiếp' : null),
          discountNote: dto.note?.trim() || null,
          discountAppliedAt: discountAmount > 0 ? new Date() : null,
          discountAppliedById: discountAmount > 0 ? shopOwnerId : null,
          totalQuoted: new Decimal(newTotalQuoted),
        },
        select: {
          id: true,
          code: true,
          status: true,
          unitPricePerM2: true,
          totalAreaM2: true,
          subtotalQuoted: true,
          discountType: true,
          discountValue: true,
          discountAmount: true,
          discountReason: true,
          discountNote: true,
          discountAppliedAt: true,
          totalQuoted: true,
          depositPaid: true,
          customerConfirmationPendingDepositPaid: true,
        },
      })

      await tx.auditLog.create({
        data: {
          userId: shopOwnerId,
          action: 'UPDATE_PROJECT_TOTAL_PRICE',
          targetEntity: 'Project',
          targetId: id,
          metaData: {
            oldTotalQuoted,
            newTotalQuoted,
            oldUnitPricePerM2,
            newUnitPricePerM2,
            totalAreaM2,
            subtotalQuoted: baseSubtotal,
            discountAmount,
          },
        },
      })

      return {
        message: 'Đã cập nhật tổng giá tiền báo giá cho dự án',
        project: {
          ...updatedProject,
          unitPricePerM2: Number(updatedProject.unitPricePerM2),
          totalAreaM2: Number(updatedProject.totalAreaM2),
          subtotalQuoted: Number(updatedProject.subtotalQuoted),
          discountAmount: Number(updatedProject.discountAmount),
          totalQuoted: Number(updatedProject.totalQuoted),
          depositPaid: Number(updatedProject.depositPaid) || 0,
          pendingDepositPaid:
            updatedProject.customerConfirmationPendingDepositPaid != null
              ? Number(updatedProject.customerConfirmationPendingDepositPaid)
              : null,
          remainingAmount: Math.max(
            0,
            Number(updatedProject.totalQuoted) -
              (Number(updatedProject.depositPaid) > 0
                ? Number(updatedProject.depositPaid)
                : Number(updatedProject.customerConfirmationPendingDepositPaid) || 0),
          ),
        },
      }
    })
  }

  /**
   * [CHỦ XƯỞNG] Áp dụng khuyến mãi / chiết khấu (theo % hoặc số tiền cố định) cho dự án ở trạng thái QUOTED
   */
  async applyDiscount(id: string, dto: ApplyProjectDiscountDto, shopOwnerId: string) {
    const { discountType, discountValue, discountReason, discountNote } = dto

    if (discountType === DiscountType.PERCENTAGE && (discountValue <= 0 || discountValue > 100)) {
      throw new BadRequestException('Tỷ lệ phần trăm giảm giá phải lớn hơn 0 và tối đa 100%.')
    }

    if (discountType === DiscountType.FIXED_AMOUNT && discountValue <= 0) {
      throw new BadRequestException('Số tiền giảm giá cố định phải lớn hơn 0.')
    }

    return this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({
        where: { id },
        select: {
          id: true,
          code: true,
          status: true,
          unitPricePerM2: true,
          subtotalQuoted: true,
          totalQuoted: true,
          doors: {
            select: {
              rawWidth: true,
              rawHeight: true,
              quantity: true,
              componentMeasurements: true,
              componentPanels: true,
              numPanels: true,
              framePriceSnapshot: true,
              glassPriceSnapshot: true,
              glassWidthTheory: true,
              glassHeightTheory: true,
              surveyQcStatus: true,
              variantRule: {
                select: {
                  requiresMullionDimension: true,
                  components: true,
                },
              },
            },
          },
        },
      })

      if (!project) {
        throw new NotFoundException('Không tìm thấy hồ sơ công trình')
      }

      if (project.status !== ProjectStatus.QUOTED) {
        throw new BadRequestException(
          'Chỉ được áp dụng khuyến mãi khi dự án ở trạng thái QUOTED sau khi khảo sát hoàn tất.',
        )
      }

      if (project.doors.length === 0 || project.doors.some((door) => door.surveyQcStatus !== SurveyQcStatus.APPROVED)) {
        throw new BadRequestException('Không thể áp dụng khuyến mãi khi còn bộ cửa chưa được QC số đo duyệt đạt.')
      }

      const totalAreaM2 = calculateProjectAreaM2(project.doors)
      const currentUnitPrice = Number(project.unitPricePerM2) || DEFAULT_UNIT_PRICE_XINGFA_65
      // Giá gốc trước khi giảm = Tổng tiền khung + Tổng tiền kính của toàn bộ các bộ cửa
      const baseSubtotal = calculateProjectQuoted(project.doors, currentUnitPrice)
      if (baseSubtotal <= 0) {
        throw new BadRequestException('Giá gốc dự toán của công trình không hợp lệ hoặc bằng 0.')
      }

      let discountAmount = 0
      if (discountType === DiscountType.PERCENTAGE) {
        discountAmount = Math.round(baseSubtotal * (discountValue / 100))
      } else {
        discountAmount = Math.round(discountValue)
      }

      if (discountAmount <= 0) {
        throw new BadRequestException('Số tiền giảm giá tính được phải lớn hơn 0.')
      }

      if (discountAmount > baseSubtotal) {
        throw new BadRequestException(
          `Số tiền giảm giá (${discountAmount.toLocaleString('vi-VN')} đ) không được vượt quá giá gốc công trình (${baseSubtotal.toLocaleString('vi-VN')} đ).`,
        )
      }

      const newTotalQuoted = Math.max(0, baseSubtotal - discountAmount)
      const newUnitPricePerM2 = totalAreaM2 > 0 ? Math.ceil(newTotalQuoted / totalAreaM2) : currentUnitPrice

      const updated = await tx.project.update({
        where: { id },
        data: {
          subtotalQuoted: new Decimal(baseSubtotal),
          discountType,
          discountValue: new Decimal(discountValue),
          discountAmount: new Decimal(discountAmount),
          discountReason: discountReason?.trim() || null,
          discountNote: discountNote?.trim() || null,
          discountAppliedAt: new Date(),
          discountAppliedById: shopOwnerId,
          totalQuoted: new Decimal(newTotalQuoted),
          unitPricePerM2: new Decimal(newUnitPricePerM2),
          totalAreaM2: new Decimal(totalAreaM2),
        },
      })

      await tx.auditLog.create({
        data: {
          userId: shopOwnerId,
          action: 'APPLY_PROJECT_DISCOUNT',
          targetEntity: 'Project',
          targetId: id,
          metaData: {
            subtotalQuoted: baseSubtotal,
            discountType,
            discountValue,
            discountAmount,
            discountReason,
            totalQuoted: newTotalQuoted,
            newUnitPricePerM2,
          },
        },
      })

      return {
        message: 'Đã áp dụng khuyến mãi thành công cho công trình',
        project: {
          id: updated.id,
          code: updated.code,
          subtotalQuoted: Number(updated.subtotalQuoted),
          discountType: updated.discountType,
          discountValue: Number(updated.discountValue),
          discountAmount: Number(updated.discountAmount),
          discountReason: updated.discountReason,
          discountNote: updated.discountNote,
          discountAppliedAt: updated.discountAppliedAt,
          totalQuoted: Number(updated.totalQuoted),
          depositPaid: Number(updated.depositPaid) || 0,
          pendingDepositPaid:
            updated.customerConfirmationPendingDepositPaid != null
              ? Number(updated.customerConfirmationPendingDepositPaid)
              : null,
          remainingAmount: Math.max(
            0,
            Number(updated.totalQuoted) -
              (Number(updated.depositPaid) > 0
                ? Number(updated.depositPaid)
                : Number(updated.customerConfirmationPendingDepositPaid) || 0),
          ),
          unitPricePerM2: Number(updated.unitPricePerM2),
          totalAreaM2: Number(updated.totalAreaM2),
        },
      }
    })
  }

  /**
   * [CHỦ XƯỞNG] Hủy bỏ khuyến mãi, khôi phục lại giá gốc cho công trình QUOTED
   */
  async removeDiscount(id: string, shopOwnerId: string) {
    return this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({
        where: { id },
        select: {
          id: true,
          code: true,
          status: true,
          unitPricePerM2: true,
          subtotalQuoted: true,
          discountAmount: true,
          doors: {
            select: {
              rawWidth: true,
              rawHeight: true,
              quantity: true,
              componentMeasurements: true,
              componentPanels: true,
              numPanels: true,
              framePriceSnapshot: true,
              glassPriceSnapshot: true,
              glassWidthTheory: true,
              glassHeightTheory: true,
              surveyQcStatus: true,
              variantRule: {
                select: {
                  requiresMullionDimension: true,
                  components: true,
                },
              },
            },
          },
        },
      })

      if (!project) {
        throw new NotFoundException('Không tìm thấy hồ sơ công trình')
      }

      if (project.status !== ProjectStatus.QUOTED) {
        throw new BadRequestException('Chỉ được thao tác khuyến mãi khi công trình ở trạng thái QUOTED.')
      }

      const totalAreaM2 = calculateProjectAreaM2(project.doors)
      const currentUnitPrice = Number(project.unitPricePerM2) || DEFAULT_UNIT_PRICE_XINGFA_65
      // Khôi phục về đúng tổng tiền khung + tổng tiền kính
      const baseSubtotal = calculateProjectQuoted(project.doors, currentUnitPrice)

      const restoredUnitPricePerM2 =
        totalAreaM2 > 0 ? Math.ceil(baseSubtotal / totalAreaM2) : DEFAULT_UNIT_PRICE_XINGFA_65

      const updated = await tx.project.update({
        where: { id },
        data: {
          discountType: null,
          discountValue: new Decimal(0),
          discountAmount: new Decimal(0),
          discountReason: null,
          discountNote: null,
          discountAppliedAt: null,
          discountAppliedById: null,
          totalQuoted: new Decimal(baseSubtotal),
          unitPricePerM2: new Decimal(restoredUnitPricePerM2),
        },
      })

      await tx.auditLog.create({
        data: {
          userId: shopOwnerId,
          action: 'REMOVE_PROJECT_DISCOUNT',
          targetEntity: 'Project',
          targetId: id,
          metaData: {
            restoredTotalQuoted: baseSubtotal,
            restoredUnitPricePerM2,
          },
        },
      })

      return {
        message: 'Đã hủy khuyến mãi và khôi phục giá gốc dự toán thành công',
        project: {
          id: updated.id,
          code: updated.code,
          subtotalQuoted: Number(updated.subtotalQuoted),
          discountAmount: 0,
          totalQuoted: Number(updated.totalQuoted),
          depositPaid: Number(updated.depositPaid) || 0,
          pendingDepositPaid:
            updated.customerConfirmationPendingDepositPaid != null
              ? Number(updated.customerConfirmationPendingDepositPaid)
              : null,
          remainingAmount: Math.max(
            0,
            Number(updated.totalQuoted) -
              (Number(updated.depositPaid) > 0
                ? Number(updated.depositPaid)
                : Number(updated.customerConfirmationPendingDepositPaid) || 0),
          ),
          unitPricePerM2: Number(updated.unitPricePerM2),
        },
      }
    })
  }

  /**
   * [CHỦ XƯỞNG] Danh sách công trình có áp dụng khuyến mãi (kèm lọc và phân trang)
   */
  async findDiscounts(query: QueryProjectDiscountsDto) {
    const page = Math.max(1, Number(query.page) || 1)
    const limit = Math.max(1, Math.min(100, Number(query.limit) || 20))
    const skip = (page - 1) * limit

    const where: Prisma.ProjectWhereInput = {
      discountAmount: { gt: 0 },
      status: { not: ProjectStatus.CANCELLED },
    }

    if (query.discountType) {
      where.discountType = query.discountType
    }

    if (query.startDate || query.endDate) {
      const discountFilter: Prisma.DateTimeNullableFilter = {}
      if (query.startDate) {
        discountFilter.gte = new Date(query.startDate)
      }
      if (query.endDate) {
        const end = new Date(query.endDate)
        if (query.endDate.length <= 10) {
          end.setHours(23, 59, 59, 999)
        }
        discountFilter.lte = end
      }
      where.discountAppliedAt = discountFilter
    }

    if (query.search?.trim()) {
      const term = query.search.trim()
      where.OR = [
        { code: { contains: term, mode: 'insensitive' } },
        { name: { contains: term, mode: 'insensitive' } },
        { clientName: { contains: term, mode: 'insensitive' } },
        { clientPhone: { contains: term, mode: 'insensitive' } },
        { discountReason: { contains: term, mode: 'insensitive' } },
      ]
    }

    const [total, projects] = await Promise.all([
      this.prisma.project.count({ where }),
      this.prisma.project.findMany({
        where,
        select: {
          id: true,
          code: true,
          name: true,
          clientName: true,
          clientPhone: true,
          status: true,
          totalAreaM2: true,
          unitPricePerM2: true,
          subtotalQuoted: true,
          discountType: true,
          discountValue: true,
          discountAmount: true,
          discountReason: true,
          discountNote: true,
          discountAppliedAt: true,
          discountAppliedById: true,
          totalQuoted: true,
          createdAt: true,
        },
        orderBy: { discountAppliedAt: 'desc' },
        skip,
        take: limit,
      }),
    ])

    const items = projects.map((p) => {
      const subtotal = Number(p.subtotalQuoted)
      const discount = Number(p.discountAmount)
      const percent = subtotal > 0 ? Math.round((discount / subtotal) * 10000) / 100 : 0
      return {
        id: p.id,
        code: p.code,
        name: p.name,
        clientName: p.clientName,
        clientPhone: p.clientPhone,
        status: p.status,
        totalAreaM2: Number(p.totalAreaM2),
        unitPricePerM2: Number(p.unitPricePerM2),
        subtotalQuoted: subtotal,
        discountType: p.discountType,
        discountValue: Number(p.discountValue),
        discountAmount: discount,
        discountPercentage: percent,
        discountReason: p.discountReason,
        discountNote: p.discountNote,
        discountAppliedAt: p.discountAppliedAt,
        discountAppliedById: p.discountAppliedById,
        totalQuoted: Number(p.totalQuoted),
      }
    })

    return {
      items,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    }
  }

  /**
   * [CHỦ XƯỞNG] Thống kê tổng hợp số tiền giảm giá & khuyến mãi
   */
  async getDiscountStatistics(query: DiscountStatisticsQueryDto) {
    const where: Prisma.ProjectWhereInput = {
      discountAmount: { gt: 0 },
      status: { not: ProjectStatus.CANCELLED },
    }

    if (query.startDate || query.endDate) {
      const discountFilter: Prisma.DateTimeNullableFilter = {}
      if (query.startDate) {
        discountFilter.gte = new Date(query.startDate)
      }
      if (query.endDate) {
        const end = new Date(query.endDate)
        if (query.endDate.length <= 10) {
          end.setHours(23, 59, 59, 999)
        }
        discountFilter.lte = end
      }
      where.discountAppliedAt = discountFilter
    }

    const projects = await this.prisma.project.findMany({
      where,
      select: {
        id: true,
        code: true,
        name: true,
        clientName: true,
        status: true,
        subtotalQuoted: true,
        discountType: true,
        discountValue: true,
        discountAmount: true,
        discountReason: true,
        totalQuoted: true,
        discountAppliedAt: true,
      },
      orderBy: { discountAppliedAt: 'desc' },
    })

    const totalDiscountedProjects = projects.length
    let totalOriginalRevenue = 0
    let totalDiscountAmount = 0
    let totalFinalRevenue = 0

    const byDiscountType = {
      PERCENTAGE: { count: 0, totalDiscountAmount: 0 },
      FIXED_AMOUNT: { count: 0, totalDiscountAmount: 0 },
    }

    const reasonMap = new Map<string, { count: number; totalAmount: number }>()

    for (const p of projects) {
      const subtotal = Number(p.subtotalQuoted)
      const discount = Number(p.discountAmount)
      const finalPrice = Number(p.totalQuoted)

      totalOriginalRevenue += subtotal
      totalDiscountAmount += discount
      totalFinalRevenue += finalPrice

      if (p.discountType === DiscountType.PERCENTAGE) {
        byDiscountType.PERCENTAGE.count++
        byDiscountType.PERCENTAGE.totalDiscountAmount += discount
      } else if (p.discountType === DiscountType.FIXED_AMOUNT) {
        byDiscountType.FIXED_AMOUNT.count++
        byDiscountType.FIXED_AMOUNT.totalDiscountAmount += discount
      }

      const reasonKey = p.discountReason?.trim() || 'Khác / Không ghi lý do'
      const existing = reasonMap.get(reasonKey) || { count: 0, totalAmount: 0 }
      existing.count++
      existing.totalAmount += discount
      reasonMap.set(reasonKey, existing)
    }

    const byReason = Array.from(reasonMap.entries())
      .map(([reason, stats]) => ({
        reason,
        count: stats.count,
        totalAmount: stats.totalAmount,
      }))
      .sort((a, b) => b.totalAmount - a.totalAmount)

    const averageDiscountPercent =
      totalOriginalRevenue > 0 ? Math.round((totalDiscountAmount / totalOriginalRevenue) * 10000) / 100 : 0

    const recentDiscounts = projects.slice(0, 5).map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      clientName: p.clientName,
      status: p.status,
      subtotalQuoted: Number(p.subtotalQuoted),
      discountAmount: Number(p.discountAmount),
      totalQuoted: Number(p.totalQuoted),
      discountReason: p.discountReason,
      discountAppliedAt: p.discountAppliedAt,
    }))

    return {
      summary: {
        totalDiscountedProjects,
        totalOriginalRevenue,
        totalDiscountAmount,
        totalFinalRevenue,
        averageDiscountPercent,
      },
      byDiscountType,
      byReason,
      recentDiscounts,
    }
  }

  // ===========================================================================
  // QC SẢN XUẤT
  // ===========================================================================

  /** Mọi dòng DoorCutItem phải đã cắt (isCut) và QC duyệt đạt (PASSED) */
  private async assertAllCutItemsQcPassed(db: Prisma.TransactionClient, projectId: string) {
    const total = await db.doorCutItem.count({ where: { projectId } })
    if (total === 0) throw new BadRequestException('Dự án chưa có chi tiết cắt nhôm nào để QC.')

    const notPassedWhere: Prisma.DoorCutItemWhereInput = {
      projectId,
      OR: [{ isCut: false }, { qcStatus: { not: QcItemStatus.PASSED } }],
    }
    const notPassedCount = await db.doorCutItem.count({ where: notPassedWhere })
    if (notPassedCount > 0) {
      const rows = await db.doorCutItem.findMany({
        where: notPassedWhere,
        select: { pieceLabel: true },
        orderBy: { pieceLabel: 'asc' },
        take: MAX_LABELS_IN_MESSAGE,
      })
      const more = notPassedCount > rows.length ? ` và ${notPassedCount - rows.length} thanh khác` : ''
      throw new BadRequestException(
        `Còn ${notPassedCount} dòng thanh chưa cắt xong hoặc chưa được QC duyệt đạt: ${rows
          .map((r) => r.pieceLabel)
          .join(', ')}${more}`,
      )
    }
  }

  /** Mọi thanh đã ráp (isAssembled) và mọi bộ cửa QC khung đạt (Door.frameQcStatus = PASSED) */
  private async assertAllFramesReady(db: Prisma.TransactionClient, projectId: string) {
    const [totalItems, unassembled] = await Promise.all([
      db.doorCutItem.count({ where: { projectId } }),
      db.doorCutItem.count({ where: { projectId, isAssembled: false } }),
    ])
    if (totalItems === 0) throw new BadRequestException('Dự án chưa có chi tiết cắt nhôm nào.')
    if (unassembled > 0) {
      throw new BadRequestException(`Còn ${unassembled} dòng thanh nhôm chưa được thợ lắp ráp xong.`)
    }

    const doorsNotPassed = await db.door.findMany({
      where: { projectId, frameQcStatus: { not: QcItemStatus.PASSED } },
      select: { code: true },
      orderBy: { code: 'asc' },
    })
    if (doorsNotPassed.length > 0) {
      const shown = doorsNotPassed
        .slice(0, MAX_LABELS_IN_MESSAGE)
        .map((d) => d.code)
        .join(', ')
      throw new BadRequestException(
        `Còn ${doorsNotPassed.length} bộ cửa chưa QC khung đạt: ${shown}${
          doorsNotPassed.length > MAX_LABELS_IN_MESSAGE ? '...' : ''
        }`,
      )
    }
  }

  /**
   * QC chốt công đoạn cắt của cả project.
   *   - Đạt: bắt buộc MỌI dòng thanh đã cắt và QC từng thanh PASSED (qua API cut-list/items/.../qc), rồi chuyển MANUFACTURING.
   *   - Không đạt: ghi biên bản lỗi cấp project (lý do + ảnh), project giữ PRODUCTION_CONFIRMED.
   */
  private async assertQcStageStarted(
    db: Pick<Prisma.TransactionClient, 'qcStageSession'>,
    projectId: string,
    stage: QcStage,
    inspectorId: string,
  ) {
    const session = await db.qcStageSession.findUnique({
      where: {
        projectId_stage_inspectorId: {
          projectId,
          stage,
          inspectorId,
        },
      },
      select: { id: true },
    })
    if (!session) {
      throw new BadRequestException(
        `QC chưa bấm bắt đầu và gửi ảnh minh chứng có mặt cho công đoạn ${stage} của công trình này.`,
      )
    }
  }

  /**
   * [QC] Bắt đầu công đoạn kiểm tra cho 1 công trình và lưu ảnh minh chứng có mặt tại hiện trường/xưởng.
   */
  async startQcStage(projectId: string, stage: QcStage, inspectorId: string, file?: QcEvidenceFile) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, code: true },
    })
    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }
    if (!file) {
      throw new BadRequestException(
        'QC phải chụp hoặc tải lên ảnh minh chứng có mặt tại hiện trường/xưởng trước khi bắt đầu duyệt.',
      )
    }

    const stageEvidenceCategory: Record<QcStage, QcEvidenceCategory> = {
      [QcStage.SURVEY_INSPECTION]: QcEvidenceCategory.SURVEY,
      [QcStage.MATERIAL_INSPECTION]: QcEvidenceCategory.CUTTING,
      [QcStage.CUTTING_INSPECTION]: QcEvidenceCategory.CUTTING,
      [QcStage.FRAME_INSTALLATION_INSPECTION]: QcEvidenceCategory.FRAME_INSTALLATION,
      [QcStage.GLASS_INSPECTION]: QcEvidenceCategory.GLASS,
      [QcStage.ON_SITE_INSPECTION]: QcEvidenceCategory.ON_SITE_INSTALLATION,
      [QcStage.FINAL_HANDOVER]: QcEvidenceCategory.FINAL_HANDOVER,
    }

    const uploaded = await this.evidenceStorage.upload(projectId, stageEvidenceCategory[stage], file, inspectorId)
    const now = new Date()

    const session = await this.prisma.qcStageSession.upsert({
      where: {
        projectId_stage_inspectorId: {
          projectId,
          stage,
          inspectorId,
        },
      },
      create: {
        projectId,
        stage,
        inspectorId,
        evidenceKey: uploaded.key,
        startedAt: now,
      },
      update: {
        evidenceKey: uploaded.key,
        startedAt: now,
      },
    })

    await this.prisma.auditLog.create({
      data: {
        userId: inspectorId,
        action: 'START_QC_STAGE',
        targetEntity: 'Project',
        targetId: projectId,
        metaData: {
          projectCode: project.code,
          stage,
          evidenceKey: uploaded.key,
        },
      },
    })

    return {
      ...session,
      evidenceUrl: await this.evidenceStorage.createDownloadUrl(projectId, session.evidenceKey),
    }
  }

  /**
   * [QC] Kiểm tra QC hiện tại đã bấm bắt đầu + gửi ảnh minh chứng cho công đoạn của công trình chưa.
   */
  async getQcStartStatus(projectId: string, inspectorId: string, stage?: QcStage) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true },
    })
    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    const sessions = await this.prisma.qcStageSession.findMany({
      where: {
        projectId,
        inspectorId,
        ...(stage ? { stage } : {}),
      },
      orderBy: { startedAt: 'desc' },
    })

    return {
      projectId,
      ...(stage ? { stage, started: sessions.length > 0 } : {}),
      startedStages: sessions.map((s) => s.stage),
      sessions,
    }
  }

  /**
   * [CHỦ XƯỞNG] Quản lý & xem tất cả hình ảnh minh chứng nhân viên và QC đã tới chỗ làm / hiện trường.
   */
  async getCheckInEvidences(query: QueryCheckInEvidenceDto) {
    const page = query.page ?? 1
    const limit = query.limit ?? 20
    const fromDate = query.fromDate ? new Date(query.fromDate) : undefined
    const toDate = query.toDate ? new Date(query.toDate) : undefined

    const dateFilter =
      fromDate || toDate
        ? {
            ...(fromDate && { gte: fromDate }),
            ...(toDate && { lte: toDate }),
          }
        : undefined

    const includeWorkerTasks =
      (!query.sourceType || query.sourceType === CheckInEvidenceSourceType.WORKER_TASK) &&
      query.role !== UserRole.QC_INSPECTOR
    const includeQcStages =
      (!query.sourceType || query.sourceType === CheckInEvidenceSourceType.QC_STAGE) &&
      (!query.role || query.role === UserRole.QC_INSPECTOR)
    const includeDoorSurvey =
      (!query.sourceType || query.sourceType === CheckInEvidenceSourceType.DOOR_SURVEY) &&
      (!query.role || query.role === UserRole.SURVEYOR)

    const [workerTasks, qcSessions, surveyDoors] = await Promise.all([
      includeWorkerTasks
        ? this.prisma.task.findMany({
            where: {
              ...(query.projectId && { projectId: query.projectId }),
              ...(query.userId && { assignedToId: query.userId }),
              ...(query.role && { assignedTo: { role: query.role } }),
              startedAt: dateFilter ?? { not: null },
              progressImages: { not: Prisma.JsonNull },
            },
            select: {
              id: true,
              projectId: true,
              taskType: true,
              status: true,
              startedAt: true,
              progressImages: true,
              assignedTo: { select: { id: true, fullName: true, phone: true, role: true } },
              project: {
                select: { id: true, code: true, name: true, clientName: true, clientAddress: true, status: true },
              },
              door: { select: { id: true, code: true, doorType: true } },
            },
            orderBy: { startedAt: 'desc' },
          })
        : Promise.resolve([]),
      includeQcStages
        ? this.prisma.qcStageSession.findMany({
            where: {
              ...(query.projectId && { projectId: query.projectId }),
              ...(query.userId && { inspectorId: query.userId }),
              ...(dateFilter && { startedAt: dateFilter }),
            },
            select: {
              id: true,
              projectId: true,
              stage: true,
              evidenceKey: true,
              startedAt: true,
              inspector: { select: { id: true, fullName: true, phone: true, role: true } },
              project: {
                select: { id: true, code: true, name: true, clientName: true, clientAddress: true, status: true },
              },
            },
            orderBy: { startedAt: 'desc' },
          })
        : Promise.resolve([]),
      includeDoorSurvey
        ? this.prisma.door.findMany({
            where: {
              ...(query.projectId && { projectId: query.projectId }),
              surveyImageKey: { not: null },
              ...(query.userId && { project: { assignedToId: query.userId } }),
            },
            select: {
              id: true,
              projectId: true,
              code: true,
              doorType: true,
              surveyImageKey: true,
              project: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                  clientName: true,
                  clientAddress: true,
                  status: true,
                  updatedAt: true,
                  assignedTo: { select: { id: true, fullName: true, phone: true, role: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
    ])

    const taskLabelMap: Record<TaskType, string> = {
      [TaskType.SURVEY]: 'Thợ đo check-in bắt đầu khảo sát',
      [TaskType.CUT_ALUMINUM]: 'Thợ cắt check-in bắt đầu kiểm định & cắt nhôm',
      [TaskType.FRAME_ASSEMBLY]: 'Thợ lắp check-in bắt đầu lắp khung tại xưởng',
      [TaskType.ON_SITE_INSTALLATION]: 'Thợ lắp check-in bắt đầu thi công hiện trường',
      [TaskType.HANDOVER_CLEANING]: 'Thợ check-in bắt đầu vệ sinh bàn giao',
    }

    const qcLabelMap: Record<QcStage, string> = {
      [QcStage.SURVEY_INSPECTION]: 'QC check-in duyệt số đo khảo sát',
      [QcStage.MATERIAL_INSPECTION]: 'QC check-in duyệt kiểm định cây nhôm',
      [QcStage.CUTTING_INSPECTION]: 'QC check-in duyệt thanh nhôm sau cắt',
      [QcStage.FRAME_INSTALLATION_INSPECTION]: 'QC check-in duyệt khung đã ráp',
      [QcStage.GLASS_INSPECTION]: 'QC check-in duyệt kính',
      [QcStage.ON_SITE_INSPECTION]: 'QC check-in nghiệm thu lắp đặt hiện trường',
      [QcStage.FINAL_HANDOVER]: 'QC check-in nghiệm thu vệ sinh bàn giao',
    }

    type RawEvidenceItem = {
      id: string
      sourceType: CheckInEvidenceSourceType
      stageOrTaskType: string
      label: string
      checkedInAt: Date
      user: { id: string; fullName: string; phone: string | null; role: UserRole } | null
      project: {
        id: string
        code: string
        name: string
        clientName: string
        clientAddress: string
        status: ProjectStatus
      }
      door: { id: string; code: string; doorType: DoorType } | null
      imageKeys: string[]
    }

    const rawItems: RawEvidenceItem[] = []

    for (const t of workerTasks) {
      const keys = Array.isArray(t.progressImages)
        ? t.progressImages.filter((k): k is string => typeof k === 'string' && k.length > 0)
        : []
      if (keys.length === 0 || !t.startedAt) continue
      rawItems.push({
        id: t.id,
        sourceType: CheckInEvidenceSourceType.WORKER_TASK,
        stageOrTaskType: t.taskType,
        label: taskLabelMap[t.taskType] ?? t.taskType,
        checkedInAt: t.startedAt,
        user: t.assignedTo,
        project: t.project,
        door: t.door,
        imageKeys: keys,
      })
    }

    for (const s of qcSessions) {
      rawItems.push({
        id: s.id,
        sourceType: CheckInEvidenceSourceType.QC_STAGE,
        stageOrTaskType: s.stage,
        label: qcLabelMap[s.stage] ?? s.stage,
        checkedInAt: s.startedAt,
        user: s.inspector,
        project: s.project,
        door: null,
        imageKeys: [s.evidenceKey],
      })
    }

    for (const d of surveyDoors) {
      if (!d.surveyImageKey) continue
      const checkedInAt = d.project.updatedAt
      if (fromDate && checkedInAt < fromDate) continue
      if (toDate && checkedInAt > toDate) continue
      rawItems.push({
        id: d.id,
        sourceType: CheckInEvidenceSourceType.DOOR_SURVEY,
        stageOrTaskType: 'DOOR_SURVEY',
        label: `Ảnh hiện trường bộ cửa ${d.code}`,
        checkedInAt,
        user: d.project.assignedTo,
        project: {
          id: d.project.id,
          code: d.project.code,
          name: d.project.name,
          clientName: d.project.clientName,
          clientAddress: d.project.clientAddress,
          status: d.project.status,
        },
        door: { id: d.id, code: d.code, doorType: d.doorType },
        imageKeys: [d.surveyImageKey],
      })
    }

    rawItems.sort((a, b) => b.checkedInAt.getTime() - a.checkedInAt.getTime())

    const byRole: Record<string, number> = {
      [UserRole.SURVEYOR]: 0,
      [UserRole.WORKSHOP_FABRICATOR]: 0,
      [UserRole.ON_SITE_INSTALLER]: 0,
      [UserRole.QC_INSPECTOR]: 0,
    }
    let workerTaskCount = 0
    let qcCheckInCount = 0
    let doorSurveyCount = 0

    for (const item of rawItems) {
      if (item.sourceType === CheckInEvidenceSourceType.WORKER_TASK) workerTaskCount++
      else if (item.sourceType === CheckInEvidenceSourceType.QC_STAGE) qcCheckInCount++
      else doorSurveyCount++

      if (item.user?.role && item.user.role in byRole) {
        byRole[item.user.role]++
      }
    }

    const total = rawItems.length
    const start = (page - 1) * limit
    const paged = rawItems.slice(start, start + limit)

    const items = await Promise.all(
      paged.map(async (item) => ({
        ...item,
        imageUrls: await Promise.all(
          item.imageKeys.map((key) => this.evidenceStorage.createDownloadUrl(item.project.id, key).catch(() => null)),
        ),
      })),
    )

    return {
      summary: {
        totalEvidences: total,
        workerTaskCount,
        qcCheckInCount,
        doorSurveyCount,
        byRole,
      },
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
      items,
    }
  }

  /**
   * [CHỦ XƯỞNG] Thống kê mức độ sử dụng Hệ nhôm, Loại kính và Kiểu biến thể cửa phổ biến nhất.
   */
  async getMaterialUsageStatistics(query: QueryMaterialUsageStatisticsDto) {
    const top = query.top ?? 20
    const excludeCancelled = query.excludeCancelled ?? true
    const fromDate = query.fromDate ? new Date(query.fromDate) : undefined
    const toDate = query.toDate ? new Date(query.toDate) : undefined

    const createdAtFilter =
      fromDate || toDate
        ? {
            ...(fromDate && { gte: fromDate }),
            ...(toDate && { lte: toDate }),
          }
        : undefined

    const [doors, systemCatalogs, glassCatalogs] = await Promise.all([
      this.prisma.door.findMany({
        where: {
          project: {
            ...(excludeCancelled && { status: { not: ProjectStatus.CANCELLED } }),
            ...(createdAtFilter && { createdAt: createdAtFilter }),
          },
        },
        select: {
          id: true,
          projectId: true,
          system: true,
          systemNameSnapshot: true,
          glassType: true,
          glassNameSnapshot: true,
          variantRuleId: true,
          doorType: true,
          quantity: true,
          rawWidth: true,
          rawHeight: true,
          componentMeasurements: true,
          variantRule: {
            select: {
              id: true,
              variantKey: true,
              name: true,
              imageKey: true,
            },
          },
        },
      }),
      this.prisma.aluminumSystemCatalog.findMany({
        select: { system: true, name: true },
      }),
      this.prisma.glassTypeCatalog.findMany({
        select: { glassType: true, name: true },
      }),
    ])

    const systemNameMap = new Map(systemCatalogs.map((s) => [s.system, s.name]))
    const glassNameMap = new Map(glassCatalogs.map((g) => [g.glassType, g.name]))

    type BucketMeta = Record<string, string | null>
    type Bucket = {
      key: string
      name: string
      meta: BucketMeta
      doorLineCount: number
      totalQuantity: number
      projectIds: Set<string>
      totalAreaM2: number
    }

    const addToBucket = (
      map: Map<string, Bucket>,
      key: string,
      name: string,
      meta: BucketMeta,
      projectId: string,
      qty: number,
      areaM2: number,
    ) => {
      const existing = map.get(key)
      if (existing) {
        existing.doorLineCount += 1
        existing.totalQuantity += qty
        existing.projectIds.add(projectId)
        existing.totalAreaM2 += areaM2
      } else {
        map.set(key, {
          key,
          name,
          meta,
          doorLineCount: 1,
          totalQuantity: qty,
          projectIds: new Set([projectId]),
          totalAreaM2: areaM2,
        })
      }
    }

    const systemMap = new Map<string, Bucket>()
    const glassMap = new Map<string, Bucket>()
    const variantMap = new Map<string, Bucket>()
    const allProjectIds = new Set<string>()
    let totalDoorQuantity = 0
    let totalAreaM2 = 0

    for (const door of doors) {
      const qty = Math.max(1, door.quantity || 1)
      const areaM2 = calculateDoorAreaM2(door) * qty
      allProjectIds.add(door.projectId)
      totalDoorQuantity += qty
      totalAreaM2 += areaM2

      const systemName = systemNameMap.get(door.system) ?? door.systemNameSnapshot ?? door.system
      addToBucket(systemMap, door.system, systemName, { system: door.system }, door.projectId, qty, areaM2)

      const glassName = glassNameMap.get(door.glassType) ?? door.glassNameSnapshot ?? door.glassType
      addToBucket(glassMap, door.glassType, glassName, { glassType: door.glassType }, door.projectId, qty, areaM2)

      const variantKey = door.variantRule?.variantKey ?? door.doorType
      const variantName = door.variantRule?.name ?? door.doorType
      const variantGroupKey = door.variantRuleId ?? `TYPE:${door.doorType}`
      addToBucket(
        variantMap,
        variantGroupKey,
        variantName,
        {
          variantRuleId: door.variantRuleId ?? null,
          variantKey,
          doorType: door.doorType,
          imageKey: door.variantRule?.imageKey ?? null,
        },
        door.projectId,
        qty,
        areaM2,
      )
    }

    const finalizeRanking = (map: Map<string, Bucket>) => {
      const sorted = [...map.values()]
        .sort((a, b) => b.totalQuantity - a.totalQuantity || b.projectIds.size - a.projectIds.size)
        .slice(0, top)
      const maxQuantity = sorted[0]?.totalQuantity ?? 0

      return sorted.map((b, index) => {
        const rank = index + 1
        const ratio = maxQuantity > 0 ? b.totalQuantity / maxQuantity : 0
        let popularityLevel: 'MOST_POPULAR' | 'HIGH' | 'MEDIUM' | 'LOW'
        let popularityLabel: string
        if (rank === 1) {
          popularityLevel = 'MOST_POPULAR'
          popularityLabel = 'Dùng nhiều nhất'
        } else if (ratio >= 0.6) {
          popularityLevel = 'HIGH'
          popularityLabel = 'Phổ biến'
        } else if (ratio >= 0.25) {
          popularityLevel = 'MEDIUM'
          popularityLabel = 'Trung bình'
        } else {
          popularityLevel = 'LOW'
          popularityLabel = 'Ít dùng'
        }

        return {
          rank,
          ...b.meta,
          name: b.name,
          popularityLevel,
          popularityLabel,
          isTopChoice: rank === 1,
        }
      })
    }

    const aluminumSystems = finalizeRanking(systemMap)
    const glassTypes = finalizeRanking(glassMap)
    const rawVariants = finalizeRanking(variantMap) as Array<
      ReturnType<typeof finalizeRanking>[number] & { imageKey?: string | null }
    >
    const doorVariants = await Promise.all(
      rawVariants.map(async (item) => ({
        ...item,
        imageUrl:
          item.imageKey && this.variantImageStorage
            ? await this.variantImageStorage.createDownloadUrl(item.imageKey)
            : null,
      })),
    )

    const topAluminumSystem = aluminumSystems[0] ?? null
    const topGlassType = glassTypes[0] ?? null
    const topDoorVariant = doorVariants[0] ?? null
    const hasData = Boolean(topAluminumSystem || topGlassType || topDoorVariant)

    const headline = hasData
      ? `Xu hướng chủ lực của xưởng: hệ nhôm "${topAluminumSystem?.name ?? '—'}", loại kính "${topGlassType?.name ?? '—'}" và kiểu cửa "${topDoorVariant?.name ?? '—'}".`
      : 'Chưa có dữ liệu sử dụng vật tư trong khoảng thời gian đã chọn.'

    return {
      summary: {
        hasData,
        headline,
        topAluminumSystem,
        topGlassType,
        topDoorVariant,
      },
      aluminumSystems,
      glassTypes,
      doorVariants,
    }
  }

  async submitCuttingQc(id: string, dto: SubmitWorkshopQcDto, inspectorId: string) {
    await this.evidenceStorage.assertEvidenceKeys(id, QcEvidenceCategory.CUTTING, dto.evidenceKeys ?? [])
    const result = await this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({
        where: { id },
        select: { id: true, code: true, status: true },
      })

      if (!project) {
        throw new NotFoundException('Không tìm thấy hồ sơ công trình')
      }
      if (project.status !== ProjectStatus.MANUFACTURING) {
        throw new BadRequestException('Chỉ kiểm tra công đoạn cắt khi project ở trạng thái MANUFACTURING.')
      }
      await this.assertQcStageStarted(tx, id, QcStage.CUTTING_INSPECTION, inspectorId)

      // Task cắt còn mở = công đoạn cắt chưa được chốt. Đã chốt rồi thì không chốt lại.
      const cuttingTask = await tx.task.findFirst({
        where: {
          projectId: id,
          taskType: TaskType.CUT_ALUMINUM,
          status: { in: [TaskStatus.TODO, TaskStatus.IN_PROGRESS, TaskStatus.REWORK] },
        },
        orderBy: { assignedAt: 'desc' },
      })
      if (!cuttingTask) {
        throw new BadRequestException('Công đoạn cắt nhôm của project đã được QC chốt trước đó.')
      }

      // Chỉ cho đạt khi MỌI thanh nhôm đã cắt xong và được QC duyệt đạt từng thanh
      if (dto.isPassed) await this.assertAllCutItemsQcPassed(tx, id)

      const ticket = await tx.qcTicket.create({
        data: {
          projectId: id,
          inspectorId,
          stage: QcStage.CUTTING_INSPECTION,
          isPassed: dto.isPassed,
          failReason: dto.failReason,
          checkItems: dto.checkItems,
          evidenceImages: dto.evidenceKeys ?? [],
        },
      })

      if (dto.isPassed) {
        const completedAt = new Date()
        const wh = await loadWorkHours(tx)
        await tx.task.update({
          where: { id: cuttingTask.id },
          data: {
            status: TaskStatus.DONE,
            completedAt,
            durationSeconds: cuttingTask.startedAt
              ? cuttingTask.durationSeconds + workingSecondsBetween(cuttingTask.startedAt, completedAt, wh)
              : cuttingTask.durationSeconds,
          },
        })
      } else {
        await tx.task.update({
          where: { id: cuttingTask.id },
          data: {
            status: TaskStatus.REWORK,
            reworkCount: { increment: 1 },
            reworkReason: dto.failReason ?? null,
          },
        })
      }

      await tx.auditLog.create({
        data: {
          userId: inspectorId,
          action: dto.isPassed ? 'QC_CUTTING_PASSED' : 'QC_CUTTING_REJECTED',
          targetEntity: 'QcTicket',
          targetId: ticket.id,
          metaData: { projectId: id, projectCode: project.code, projectStatus: project.status },
        },
      })

      return {
        message: dto.isPassed
          ? 'QC phần cắt đạt; đã chốt công đoạn cắt nhôm, thợ lắp có thể ráp khung.'
          : 'QC phần cắt chưa đạt; đã ghi nhận lỗi và ảnh minh chứng, thợ cắt cần làm lại.',
        qcTicket: ticket,
        projectStatus: project.status,
        projectCode: project.code,
      }
    })

    void this.notificationsService
      ?.notifyCuttingQcResult({
        isPassed: dto.isPassed,
        projectCode: result.projectCode,
        projectId: id,
        failReason: dto.failReason,
      })
      .catch(() => undefined)

    return {
      message: result.message,
      qcTicket: result.qcTicket,
      projectStatus: result.projectStatus,
    }
  }

  /**
   * QC kiểm tra khung của MỘT bộ cửa sau khi thợ lắp ráp xong.
   *   - Đạt: Door.frameQcStatus = PASSED.
   *   - Lỗi: Door.frameQcStatus = REJECTED (+ lý do), mọi thanh của bộ về isAssembled = false để thợ lắp ráp lại.
   * Mỗi lần ghi 1 QcTicket (doorId). Mọi bộ PASSED là một điều kiện để READY_TO_SHIP.
   */
  async submitDoorFrameQc(projectId: string, doorId: string, dto: SubmitWorkshopQcDto, inspectorId: string) {
    await this.evidenceStorage.assertEvidenceKeys(
      projectId,
      QcEvidenceCategory.FRAME_INSTALLATION,
      dto.evidenceKeys ?? [],
    )
    const result = await this.prisma.$transaction(async (tx) => {
      const door = await tx.door.findFirst({
        where: { id: doorId, projectId },
        select: { id: true, code: true, project: { select: { code: true, status: true } } },
      })
      if (!door) {
        throw new NotFoundException('Không tìm thấy bộ cửa trong công trình')
      }
      if (door.project.status !== ProjectStatus.MANUFACTURING) {
        throw new BadRequestException('Chỉ kiểm tra khung sau lắp ráp khi project ở trạng thái MANUFACTURING.')
      }
      await this.assertQcStageStarted(tx, projectId, QcStage.FRAME_INSTALLATION_INSPECTION, inspectorId)

      const [totalLines, unassembledLines] = await Promise.all([
        tx.doorCutItem.count({ where: { projectId, doorId } }),
        tx.doorCutItem.count({ where: { projectId, doorId, isAssembled: false } }),
      ])
      if (totalLines === 0) {
        throw new BadRequestException(`Bộ cửa ${door.code} chưa có thanh nhôm nào.`)
      }
      if (unassembledLines > 0) {
        throw new BadRequestException(
          `Bộ cửa ${door.code} còn ${unassembledLines} dòng thanh chưa được thợ lắp báo ráp xong.`,
        )
      }

      // QC theo từng thợ: bộ cửa phải có task lắp khung và thợ đã báo xong (DONE)
      const frameTask = await this.findDoorTask(tx, projectId, doorId, TaskType.FRAME_ASSEMBLY)
      if (!frameTask || frameTask.status !== TaskStatus.DONE) {
        throw new BadRequestException(`Bộ cửa ${door.code} chưa được thợ lắp khung báo xong, QC chưa kiểm được.`)
      }

      await tx.door.update({
        where: { id: doorId },
        data: {
          frameQcStatus: dto.isPassed ? QcItemStatus.PASSED : QcItemStatus.REJECTED,
          frameQcCheckedAt: new Date(),
          frameQcCheckedById: inspectorId,
          frameQcFailReason: dto.isPassed ? null : dto.failReason,
        },
      })
      if (!dto.isPassed) {
        // Trả về cho thợ lắp ráp lại
        await tx.doorCutItem.updateMany({
          where: { projectId, doorId },
          data: { isAssembled: false, assembledAt: null, assembledById: null },
        })
        // Trả task lắp khung của bộ cửa về REWORK để đúng thợ đó ráp lại
        await tx.task.update({
          where: { id: frameTask.id },
          data: {
            status: TaskStatus.REWORK,
            completedAt: null,
            completedQuota: 0,
            reworkCount: { increment: 1 },
            reworkReason: dto.failReason ?? null,
          },
        })
      }

      const ticket = await tx.qcTicket.create({
        data: {
          projectId,
          doorId,
          inspectorId,
          workerId: frameTask.assignedToId,
          taskId: frameTask.id,
          stage: QcStage.FRAME_INSTALLATION_INSPECTION,
          isPassed: dto.isPassed,
          failReason: dto.failReason,
          checkItems: dto.checkItems,
          evidenceImages: dto.evidenceKeys ?? [],
        },
      })

      await tx.auditLog.create({
        data: {
          userId: inspectorId,
          action: dto.isPassed ? 'QC_FRAME_INSTALLATION_PASSED' : 'QC_FRAME_INSTALLATION_REJECTED',
          targetEntity: 'QcTicket',
          targetId: ticket.id,
          metaData: {
            projectId,
            projectCode: door.project.code,
            doorId,
            doorCode: door.code,
            workerId: frameTask.assignedToId,
            workerName: frameTask.assignedTo.fullName,
          },
        },
      })

      const doorsNotPassed = await tx.door.count({
        where: { projectId, frameQcStatus: { not: QcItemStatus.PASSED } },
      })
      return {
        message: dto.isPassed
          ? `QC khung bộ cửa ${door.code} đạt.`
          : `QC khung bộ cửa ${door.code} chưa đạt; đã ghi nhận lỗi và trả thợ lắp ráp lại.`,
        doorId,
        doorCode: door.code,
        frameQcStatus: dto.isPassed ? QcItemStatus.PASSED : QcItemStatus.REJECTED,
        qcTicketId: ticket.id,
        remainingDoorsNotPassed: doorsNotPassed,
        allFramesPassed: doorsNotPassed === 0,
        projectCode: door.project.code,
        workerId: frameTask.assignedToId,
        workerName: frameTask.assignedTo.fullName,
      }
    })

    void this.notificationsService
      ?.notifyDoorFrameQcResult({
        isPassed: dto.isPassed,
        projectCode: result.projectCode,
        projectId,
        doorCode: result.doorCode,
        doorId,
        failReason: dto.failReason,
      })
      .catch(() => undefined)

    // QC khung đạt = một bộ xong, thợ rảnh tay: quét các dự án còn thiếu thợ để giao bù
    if (dto.isPassed) void this.productionAssignment?.topUpAll().catch(() => undefined)

    return {
      message: result.message,
      doorId: result.doorId,
      doorCode: result.doorCode,
      frameQcStatus: result.frameQcStatus,
      qcTicketId: result.qcTicketId,
      remainingDoorsNotPassed: result.remainingDoorsNotPassed,
      allFramesPassed: result.allFramesPassed,
      workerId: result.workerId,
      workerName: result.workerName,
    }
  }

  /** Tiến độ ráp và QC khung theo từng bộ cửa */
  async getFrameStatus(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: { id: true, code: true, status: true },
    })
    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    const [doors, items, qcTickets] = await Promise.all([
      this.prisma.door.findMany({
        where: { projectId: id },
        orderBy: { code: 'asc' },
        select: {
          id: true,
          code: true,
          doorType: true,
          frameQcStatus: true,
          frameQcCheckedAt: true,
          frameQcFailReason: true,
        },
      }),
      this.prisma.doorCutItem.findMany({
        where: { projectId: id },
        select: { doorId: true, isAssembled: true },
      }),
      this.prisma.qcTicket.findMany({
        where: { projectId: id, stage: QcStage.FRAME_INSTALLATION_INSPECTION },
        include: { inspector: { select: { id: true, fullName: true, phone: true } } },
        orderBy: { createdAt: 'desc' },
      }),
    ])

    const frameTasks = await this.findLatestDoorTasks(id, TaskType.FRAME_ASSEMBLY)
    const qcTicketsByDoor = new Map<string, typeof qcTickets>()
    for (const ticket of qcTickets) {
      if (!ticket.doorId) continue
      const doorTickets = qcTicketsByDoor.get(ticket.doorId) ?? []
      doorTickets.push(ticket)
      qcTicketsByDoor.set(ticket.doorId, doorTickets)
    }

    const linesByDoor = new Map<string, { total: number; assembled: number }>()
    for (const item of items) {
      const stat = linesByDoor.get(item.doorId) ?? { total: 0, assembled: 0 }
      stat.total += 1
      if (item.isAssembled) stat.assembled += 1
      linesByDoor.set(item.doorId, stat)
    }

    const doorRows = doors.map((door) => {
      const stat = linesByDoor.get(door.id) ?? { total: 0, assembled: 0 }
      return {
        doorId: door.id,
        doorCode: door.code,
        doorType: door.doorType,
        totalLines: stat.total,
        assembledLines: stat.assembled,
        isAssembled: stat.total > 0 && stat.assembled === stat.total,
        frameQcStatus: door.frameQcStatus,
        frameQcCheckedAt: door.frameQcCheckedAt,
        frameQcFailReason: door.frameQcFailReason,
        qcTickets: qcTicketsByDoor.get(door.id) ?? [],
        assignedWorker: frameTasks.get(door.id)?.assignedTo ?? null,
        taskStatus: frameTasks.get(door.id)?.status ?? null,
        taskPlannedStartAt: frameTasks.get(door.id)?.plannedStartAt ?? null,
        taskDueAt: frameTasks.get(door.id)?.dueAt ?? null,
        taskCompletedAt: frameTasks.get(door.id)?.completedAt ?? null,
        taskReworkCount: frameTasks.get(door.id)?.reworkCount ?? 0,
      }
    })

    return {
      project,
      summary: {
        totalDoors: doorRows.length,
        assembledDoors: doorRows.filter((d) => d.isAssembled).length,
        framePassedDoors: doorRows.filter((d) => d.frameQcStatus === QcItemStatus.PASSED).length,
        frameRejectedDoors: doorRows.filter((d) => d.frameQcStatus === QcItemStatus.REJECTED).length,
        allFramesPassed: doorRows.length > 0 && doorRows.every((d) => d.frameQcStatus === QcItemStatus.PASSED),
      },
      doors: doorRows,
    }
  }

  /**
   * [Luồng 4] QC kiểm tra nghiệm thu lắp đặt tại hiện trường cho từng bộ cửa (Stage: ON_SITE_INSPECTION)
   * 4 Tiêu chí:
   * 1. frameAndFixing (Khung bao & Cố định: Nivo thẳng, chắc chắn, keo bọt nở + silicone chống thấm)
   * 2. aestheticsAndJoints (Thẩm mỹ & Mối nối: Nhôm không trầy, góc cắt 45 độ kín khít không lệch mí)
   * 3. operation (Vận hành: Đóng mở nhẹ êm, khít gioăng cao su, không xệ cánh, khóa chốt khớp)
   * 4. waterproofing (Chống nước: Lỗ thoát nước thông, xịt nước thử không ngấm)
   *
   * - Nếu ĐẠT: Door.siteQcStatus = PASSED. Bắt buộc ảnh minh chứng làm bằng chứng chất lượng sau này.
   *   Nếu toàn bộ cửa của dự án đã đạt siteQcStatus = PASSED, tự động chuyển dự án sang QC_PASSED!
   * - Nếu CHƯA ĐẠT: Door.siteQcStatus = REJECTED, failReason + ảnh minh chứng lỗi để chủ xưởng & thợ xử lý.
   */
  async submitSiteQc(projectId: string, doorId: string, inspectorId: string, dto: SubmitSiteQcDto) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        code: true,
        status: true,
        assignedInstallers: { select: { id: true, fullName: true, phone: true } },
      },
    })
    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    const allowedProjectStatuses: ProjectStatus[] = [ProjectStatus.INSTALLING]
    if (!allowedProjectStatuses.includes(project.status)) {
      throw new BadRequestException(
        `Chỉ được thực hiện QC lắp đặt hiện trường khi công trình ở trạng thái INSTALLING (hiện tại: ${project.status}).`,
      )
    }
    await this.assertQcStageStarted(this.prisma, projectId, QcStage.ON_SITE_INSPECTION, inspectorId)

    const door = await this.prisma.door.findUnique({
      where: { id: doorId },
      include: {
        project: { select: { id: true, code: true } },
      },
    })
    if (!door || door.projectId !== projectId) {
      throw new NotFoundException(`Bộ cửa '${doorId}' không tồn tại trong công trình này.`)
    }

    // Cửa đã nghiệm thu lắp đặt đạt thì không chấm lại (tránh trả REWORK khi dự án đã QC_PASSED)
    if (door.siteQcStatus === QcItemStatus.PASSED) {
      throw new BadRequestException(`Bộ cửa '${door.code}' đã nghiệm thu lắp đặt đạt, không cần chấm lại.`)
    }

    const siteTask = await this.prisma.task.findFirst({
      where: { projectId, doorId, taskType: TaskType.ON_SITE_INSTALLATION },
      orderBy: { assignedAt: 'desc' },
    })
    if (!siteTask || siteTask.status !== TaskStatus.DONE) {
      throw new BadRequestException(`Bộ cửa ${door.code} chưa được thợ thi công báo xong (khung + kính).`)
    }

    if (!dto.isPassed && !dto.failReason?.trim()) {
      throw new BadRequestException('Bắt buộc nhập lý do lỗi (failReason) khi nghiệm thu lắp đặt không đạt.')
    }

    if (dto.isPassed) {
      const { frameAndFixing, aestheticsAndJoints, operation, waterproofing } = dto.checkItems
      if (!frameAndFixing || !aestheticsAndJoints || !operation || !waterproofing) {
        throw new BadRequestException(
          'Không thể đánh giá ĐẠT khi vẫn còn tiêu chí lắp đặt chưa thỏa mãn (cả 4 tiêu chí phải là true).',
        )
      }
    }

    await this.evidenceStorage.assertEvidenceKeys(projectId, QcEvidenceCategory.ON_SITE_INSTALLATION, dto.evidenceKeys)

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.door.update({
        where: { id: doorId },
        data: {
          siteQcStatus: dto.isPassed ? QcItemStatus.PASSED : QcItemStatus.REJECTED,
          siteQcCheckedAt: new Date(),
          siteQcCheckedById: inspectorId,
          siteQcFailReason: dto.isPassed ? null : dto.failReason,
          // Gộp lắp đặt & vệ sinh: đồng bộ trạng thái vệ sinh bàn giao theo kết quả nghiệm thu lắp đặt
          handoverQcStatus: dto.isPassed ? QcItemStatus.PASSED : QcItemStatus.REJECTED,
          handoverQcCheckedAt: new Date(),
          handoverQcCheckedById: inspectorId,
          handoverQcFailReason: dto.isPassed ? null : dto.failReason,
        },
      })

      if (!dto.isPassed) {
        // Lỗi: trả task về REWORK cho đúng thợ, bỏ tick kính để thợ làm lại và tick lại khi báo xong
        await tx.task.update({
          where: { id: siteTask.id },
          data: {
            status: TaskStatus.REWORK,
            completedAt: null,
            completedQuota: 0,
            reworkCount: { increment: 1 },
            reworkReason: dto.failReason ?? null,
          },
        })
        await tx.doorGlassItem.updateMany({ where: { projectId, doorId }, data: { isInstalled: false } })
      }

      const ticket = await tx.qcTicket.create({
        data: {
          projectId,
          doorId,
          inspectorId,
          workerId: siteTask.assignedToId,
          taskId: siteTask.id,
          stage: QcStage.ON_SITE_INSPECTION,
          isPassed: dto.isPassed,
          failReason: dto.failReason ?? null,
          checkItems: dto.checkItems as unknown as Prisma.InputJsonValue,
          evidenceImages: dto.evidenceKeys,
        },
      })

      await tx.auditLog.create({
        data: {
          userId: inspectorId,
          action: dto.isPassed ? 'QC_SITE_INSTALLATION_PASSED' : 'QC_SITE_INSTALLATION_REJECTED',
          targetEntity: 'QcTicket',
          targetId: ticket.id,
          metaData: {
            projectId,
            projectCode: door.project.code,
            doorId,
            doorCode: door.code,
            checkItems: dto.checkItems as unknown as Prisma.InputJsonValue,
          },
        },
      })

      const remainingDoorsNotPassed = await tx.door.count({
        where: { projectId, siteQcStatus: { not: QcItemStatus.PASSED } },
      })

      const allDoorsSitePassed = remainingDoorsNotPassed === 0
      let nextProjectStatus = project.status

      if (dto.isPassed && allDoorsSitePassed && project.status === ProjectStatus.INSTALLING) {
        await tx.project.update({
          where: { id: projectId },
          data: { status: ProjectStatus.QC_PASSED },
        })
        nextProjectStatus = ProjectStatus.QC_PASSED
        await tx.auditLog.create({
          data: {
            userId: inspectorId,
            action: 'TRANSITION_TO_QC_PASSED',
            targetEntity: 'Project',
            targetId: projectId,
            metaData: { trigger: 'ALL_DOORS_SITE_QC_PASSED', projectCode: door.project.code },
          },
        })
      }

      return {
        message: dto.isPassed
          ? `Nghiệm thu lắp đặt bộ cửa ${door.code} ĐẠT chuẩn.`
          : `Nghiệm thu lắp đặt bộ cửa ${door.code} CHƯA ĐẠT; đã ghi nhận lý do và hình ảnh lỗi.`,
        doorId,
        doorCode: door.code,
        siteQcStatus: dto.isPassed ? QcItemStatus.PASSED : QcItemStatus.REJECTED,
        qcTicketId: ticket.id,
        remainingDoorsNotPassed,
        allDoorsSitePassed,
        projectStatus: nextProjectStatus,
        installerIds: project.assignedInstallers.map((i) => i.id),
      }
    })

    void this.notificationsService
      ?.notifySiteQcResult({
        isPassed: dto.isPassed,
        projectCode: door.project.code,
        projectId,
        doorCode: door.code,
        doorId,
        installerIds: [siteTask.assignedToId],
        failReason: dto.failReason,
        allDoorsPassed: result.allDoorsSitePassed,
      })
      .catch(() => undefined)

    return {
      message: result.message,
      doorId: result.doorId,
      doorCode: result.doorCode,
      siteQcStatus: result.siteQcStatus,
      qcTicketId: result.qcTicketId,
      remainingDoorsNotPassed: result.remainingDoorsNotPassed,
      allDoorsSitePassed: result.allDoorsSitePassed,
      projectStatus: result.projectStatus,
    }
  }

  /**
   * [Luồng 4] Xem tiến độ thi công & nghiệm thu lắp đặt hiện trường toàn bộ cửa của dự án
   */
  async getSiteStatus(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: {
        id: true,
        code: true,
        status: true,
        assignedInstallers: {
          select: { id: true, fullName: true, phone: true, role: true },
          orderBy: { fullName: 'asc' },
        },
      },
    })
    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    const doors = await this.prisma.door.findMany({
      where: { projectId: id },
      orderBy: { code: 'asc' },
      select: {
        id: true,
        code: true,
        doorType: true,
        system: true,
        rawWidth: true,
        rawHeight: true,
        frameQcStatus: true,
        siteQcStatus: true,
        siteQcCheckedAt: true,
        siteQcCheckedById: true,
        siteQcFailReason: true,
        handoverQcStatus: true,
      },
    })

    const totalDoors = doors.length
    const passedDoors = doors.filter((d) => d.siteQcStatus === QcItemStatus.PASSED).length
    const rejectedDoors = doors.filter((d) => d.siteQcStatus === QcItemStatus.REJECTED).length
    const pendingDoors = doors.filter((d) => d.siteQcStatus === QcItemStatus.PENDING).length
    const allDoorsSitePassed = totalDoors > 0 && passedDoors === totalDoors
    const siteTasks = await this.findLatestDoorTasks(id, TaskType.ON_SITE_INSTALLATION)
    const doorsWithWorker = doors.map((d) => ({
      ...d,
      assignedWorker: siteTasks.get(d.id)?.assignedTo ?? null,
      taskStatus: siteTasks.get(d.id)?.status ?? null,
      taskPlannedStartAt: siteTasks.get(d.id)?.plannedStartAt ?? null,
      taskDueAt: siteTasks.get(d.id)?.dueAt ?? null,
      taskCompletedAt: siteTasks.get(d.id)?.completedAt ?? null,
      taskReworkCount: siteTasks.get(d.id)?.reworkCount ?? 0,
    }))

    return {
      project: {
        id: project.id,
        code: project.code,
        status: project.status,
      },
      summary: {
        totalDoors,
        passedDoors,
        rejectedDoors,
        pendingDoors,
        allDoorsSitePassed,
      },
      assignedInstallers: project.assignedInstallers,
      doors: doorsWithWorker,
    }
  }

  /**
   * [Luồng 4] Xem lịch sử biên bản nghiệm thu lắp đặt hiện trường (QcStage: ON_SITE_INSPECTION)
   */
  async getSiteQcHistory(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: {
        id: true,
        code: true,
        status: true,
        assignedInstallers: {
          select: { id: true, fullName: true, phone: true, role: true },
          orderBy: { fullName: 'asc' },
        },
      },
    })
    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    const qcTickets = await this.prisma.qcTicket.findMany({
      where: {
        projectId: id,
        stage: QcStage.ON_SITE_INSPECTION,
      },
      include: {
        door: {
          select: {
            id: true,
            code: true,
            doorType: true,
            system: true,
            rawWidth: true,
            rawHeight: true,
          },
        },
        inspector: {
          select: {
            id: true,
            fullName: true,
            phone: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    })

    return {
      project: {
        id: project.id,
        code: project.code,
        status: project.status,
      },
      assignedInstallers: project.assignedInstallers,
      totalTickets: qcTickets.length,
      qcTickets: await this.withWorkers(qcTickets),
    }
  }

  /**
   * [Luồng 5] Nghiệm thu vệ sinh & bàn giao phụ kiện cho từng bộ cửa
   * - Điều kiện tiên quyết: Bộ cửa phải có siteQcStatus === PASSED (đã nghiệm thu lắp đặt xong ở Luồng 4).
   * - isPassed = true: 3 tiêu chí (lột màng bảo vệ, lau kính/hút bụi, bàn giao phụ kiện/chìa khóa) phải là true.
   * - isPassed = false: Bắt buộc có failReason.
   * - Dự án phải ở trạng thái [INSTALLING, QC_PASSED, HANDING_OVER].
   */
  async submitHandoverQc(projectId: string, doorId: string, inspectorId: string, dto: SubmitHandoverQcDto) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        code: true,
        status: true,
        assignedInstallers: { select: { id: true, fullName: true, phone: true } },
      },
    })
    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    const allowedProjectStatuses: ProjectStatus[] = [ProjectStatus.INSTALLING]
    if (!allowedProjectStatuses.includes(project.status)) {
      throw new BadRequestException(
        `Chỉ được thực hiện QC vệ sinh & bàn giao khi công trình ở trạng thái ${allowedProjectStatuses.join(', ')} (hiện tại: ${project.status}).`,
      )
    }
    await this.assertQcStageStarted(this.prisma, projectId, QcStage.FINAL_HANDOVER, inspectorId)

    const door = await this.prisma.door.findUnique({
      where: { id: doorId },
      include: {
        project: { select: { id: true, code: true } },
      },
    })
    if (!door || door.projectId !== projectId) {
      throw new NotFoundException(`Bộ cửa '${doorId}' không tồn tại trong công trình này.`)
    }

    // Tiền đề bắt buộc: Cửa phải nghiệm thu lắp đặt đạt chuẩn (Luồng 4) trước khi nghiệm thu vệ sinh (Luồng 5)
    if (door.siteQcStatus !== QcItemStatus.PASSED) {
      throw new BadRequestException(
        `Bộ cửa '${door.code}' chưa được nghiệm thu lắp đặt đạt chuẩn (siteQcStatus hiện tại: ${door.siteQcStatus}). Bắt buộc hoàn tất nghiệm thu lắp đặt hiện trường trước khi nghiệm thu vệ sinh bàn giao.`,
      )
    }

    if (!dto.isPassed && !dto.failReason?.trim()) {
      throw new BadRequestException('Bắt buộc nhập lý do lỗi (failReason) khi nghiệm thu vệ sinh / phụ kiện không đạt.')
    }

    if (dto.isPassed) {
      const { protectiveFilmRemoved, cleanedAndPolished, accessoriesAndKeysComplete } = dto.checkItems
      if (!protectiveFilmRemoved || !cleanedAndPolished || !accessoriesAndKeysComplete) {
        throw new BadRequestException(
          'Không thể đánh giá ĐẠT khi vẫn còn tiêu chí vệ sinh hoặc phụ kiện chưa hoàn tất (cả 3 tiêu chí phải là true).',
        )
      }
    }

    // Cửa đã vệ sinh đạt thì không chấm lại
    if (door.handoverQcStatus === QcItemStatus.PASSED) {
      throw new BadRequestException(`Bộ cửa '${door.code}' đã nghiệm thu vệ sinh đạt, không cần chấm lại.`)
    }

    // Vệ sinh bàn giao do thợ được giao (HANDOVER_CLEANING) làm; nếu không có task vệ sinh riêng thì fallback về task thi công lắp đặt (ON_SITE_INSTALLATION)
    let cleaningTask = await this.findDoorTask(this.prisma, projectId, doorId, TaskType.HANDOVER_CLEANING)
    if (!cleaningTask) {
      cleaningTask = await this.findDoorTask(this.prisma, projectId, doorId, TaskType.ON_SITE_INSTALLATION)
    }
    if (!cleaningTask) {
      throw new BadRequestException(`Bộ cửa ${door.code} chưa được giao thợ thi công hoặc vệ sinh.`)
    }
    if (cleaningTask.status !== TaskStatus.DONE) {
      throw new BadRequestException(`Bộ cửa ${door.code} chưa được thợ báo hoàn thành, QC chưa chấm được.`)
    }

    await this.evidenceStorage.assertEvidenceKeys(projectId, QcEvidenceCategory.FINAL_HANDOVER, dto.evidenceKeys)

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.door.update({
        where: { id: doorId },
        data: {
          handoverQcStatus: dto.isPassed ? QcItemStatus.PASSED : QcItemStatus.REJECTED,
          handoverQcCheckedAt: new Date(),
          handoverQcCheckedById: inspectorId,
          handoverQcFailReason: dto.isPassed ? null : dto.failReason,
        },
      })

      if (!dto.isPassed) {
        // Lỗi: trả task vệ sinh về REWORK cho đúng thợ làm lại
        await tx.task.update({
          where: { id: cleaningTask.id },
          data: {
            status: TaskStatus.REWORK,
            completedAt: null,
            completedQuota: 0,
            reworkCount: { increment: 1 },
            reworkReason: dto.failReason ?? null,
          },
        })
      }

      const ticket = await tx.qcTicket.create({
        data: {
          projectId,
          doorId,
          inspectorId,
          workerId: cleaningTask.assignedToId,
          taskId: cleaningTask.id,
          stage: QcStage.FINAL_HANDOVER,
          isPassed: dto.isPassed,
          failReason: dto.failReason ?? null,
          checkItems: dto.checkItems as unknown as Prisma.InputJsonValue,
          evidenceImages: dto.evidenceKeys,
        },
      })

      await tx.auditLog.create({
        data: {
          userId: inspectorId,
          action: dto.isPassed ? 'QC_HANDOVER_PASSED' : 'QC_HANDOVER_REJECTED',
          targetEntity: 'QcTicket',
          targetId: ticket.id,
          metaData: {
            projectId,
            projectCode: door.project.code,
            doorId,
            doorCode: door.code,
            checkItems: dto.checkItems as unknown as Prisma.InputJsonValue,
          },
        },
      })

      const [remainingDoorsNotPassed, remainingSiteNotPassed] = await Promise.all([
        tx.door.count({ where: { projectId, handoverQcStatus: { not: QcItemStatus.PASSED } } }),
        tx.door.count({ where: { projectId, siteQcStatus: { not: QcItemStatus.PASSED } } }),
      ])
      const allDoorsHandoverPassed = remainingDoorsNotPassed === 0

      // Mọi cửa đạt cả lắp đặt lẫn vệ sinh thì project sang QC_PASSED
      let nextProjectStatus: ProjectStatus = project.status
      if (
        dto.isPassed &&
        allDoorsHandoverPassed &&
        remainingSiteNotPassed === 0 &&
        project.status === ProjectStatus.INSTALLING
      ) {
        const moved = await tx.project.updateMany({
          where: { id: projectId, status: ProjectStatus.INSTALLING },
          data: { status: ProjectStatus.QC_PASSED },
        })
        if (moved.count === 1) {
          nextProjectStatus = ProjectStatus.QC_PASSED
          await tx.auditLog.create({
            data: {
              userId: inspectorId,
              action: 'TRANSITION_TO_QC_PASSED',
              targetEntity: 'Project',
              targetId: projectId,
              metaData: { trigger: 'ALL_DOORS_SITE_AND_HANDOVER_QC_PASSED', projectCode: door.project.code },
            },
          })
        }
      }

      return {
        message: dto.isPassed
          ? `Nghiệm thu vệ sinh & phụ kiện bộ cửa ${door.code} ĐẠT chuẩn bàn giao.`
          : `Nghiệm thu vệ sinh & phụ kiện bộ cửa ${door.code} CHƯA ĐẠT; đã ghi nhận lý do và hình ảnh lỗi.`,
        doorId,
        doorCode: door.code,
        handoverQcStatus: dto.isPassed ? QcItemStatus.PASSED : QcItemStatus.REJECTED,
        qcTicketId: ticket.id,
        remainingDoorsNotPassed,
        allDoorsHandoverPassed,
        projectStatus: nextProjectStatus,
        installerIds: [cleaningTask.assignedToId],
      }
    })

    void this.notificationsService
      ?.notifyHandoverQcResult({
        isPassed: dto.isPassed,
        projectCode: door.project.code,
        projectId,
        doorCode: door.code,
        doorId,
        installerIds: result.installerIds,
        failReason: dto.failReason,
        allDoorsHandoverPassed: result.allDoorsHandoverPassed,
      })
      .catch(() => undefined)

    return {
      message: result.message,
      doorId: result.doorId,
      doorCode: result.doorCode,
      handoverQcStatus: result.handoverQcStatus,
      qcTicketId: result.qcTicketId,
      remainingDoorsNotPassed: result.remainingDoorsNotPassed,
      allDoorsHandoverPassed: result.allDoorsHandoverPassed,
      projectStatus: result.projectStatus,
    }
  }

  /**
   * [Luồng 5] Xem tiến độ vệ sinh & nghiệm thu bàn giao toàn bộ cửa của dự án
   */
  async getHandoverStatus(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: {
        id: true,
        code: true,
        status: true,
        assignedInstallers: {
          select: { id: true, fullName: true, phone: true, role: true },
          orderBy: { fullName: 'asc' },
        },
      },
    })
    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    const doors = await this.prisma.door.findMany({
      where: { projectId: id },
      orderBy: { code: 'asc' },
      select: {
        id: true,
        code: true,
        doorType: true,
        system: true,
        rawWidth: true,
        rawHeight: true,
        siteQcStatus: true,
        handoverQcStatus: true,
        handoverQcCheckedAt: true,
        handoverQcCheckedById: true,
        handoverQcFailReason: true,
      },
    })

    const totalDoors = doors.length
    const sitePassedDoors = doors.filter((d) => d.siteQcStatus === QcItemStatus.PASSED).length
    const handoverPassedDoors = doors.filter((d) => d.handoverQcStatus === QcItemStatus.PASSED).length
    const handoverRejectedDoors = doors.filter((d) => d.handoverQcStatus === QcItemStatus.REJECTED).length
    const handoverPendingDoors = doors.filter((d) => d.handoverQcStatus === QcItemStatus.PENDING).length
    const readyForCompleteHandover = totalDoors > 0 && handoverPassedDoors === totalDoors
    const cleaningTasks = await this.findLatestDoorTasks(id, TaskType.HANDOVER_CLEANING)
    const doorsWithWorker = doors.map((d) => ({
      ...d,
      assignedWorker: cleaningTasks.get(d.id)?.assignedTo ?? null,
      taskId: cleaningTasks.get(d.id)?.id ?? null,
      taskStatus: cleaningTasks.get(d.id)?.status ?? null,
      taskPlannedStartAt: cleaningTasks.get(d.id)?.plannedStartAt ?? null,
      taskDueAt: cleaningTasks.get(d.id)?.dueAt ?? null,
      taskCompletedAt: cleaningTasks.get(d.id)?.completedAt ?? null,
      taskReworkCount: cleaningTasks.get(d.id)?.reworkCount ?? 0,
    }))
    const cleaningUnassignedDoors = doors.filter(
      (d) =>
        d.siteQcStatus === QcItemStatus.PASSED &&
        d.handoverQcStatus !== QcItemStatus.PASSED &&
        !cleaningTasks.has(d.id),
    ).length

    return {
      project: {
        id: project.id,
        code: project.code,
        status: project.status,
      },
      summary: {
        totalDoors,
        sitePassedDoors,
        handoverPassedDoors,
        handoverRejectedDoors,
        handoverPendingDoors,
        cleaningUnassignedDoors,
        readyForCompleteHandover,
      },
      assignedInstallers: project.assignedInstallers,
      doors: doorsWithWorker,
    }
  }

  /**
   * [Luồng 5] Xem lịch sử biên bản nghiệm thu vệ sinh & bàn giao (QcStage: FINAL_HANDOVER)
   */
  async getHandoverQcHistory(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: {
        id: true,
        code: true,
        status: true,
        assignedInstallers: {
          select: { id: true, fullName: true, phone: true, role: true },
          orderBy: { fullName: 'asc' },
        },
      },
    })
    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    const qcTickets = await this.prisma.qcTicket.findMany({
      where: {
        projectId: id,
        stage: QcStage.FINAL_HANDOVER,
      },
      include: {
        door: {
          select: {
            id: true,
            code: true,
            doorType: true,
            system: true,
            rawWidth: true,
            rawHeight: true,
          },
        },
        inspector: {
          select: {
            id: true,
            fullName: true,
            phone: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    })

    return {
      project: {
        id: project.id,
        code: project.code,
        status: project.status,
      },
      assignedInstallers: project.assignedInstallers,
      totalTickets: qcTickets.length,
      qcTickets: await this.withWorkers(qcTickets),
    }
  }

  /**
   * [CHI PHÍ PHÁT SINH] Thêm một khoản chi phí phát sinh cho công trình
   * - Thợ chỉ được tạo với payer = 'WORKSHOP'. Chỉ SHOP_OWNER mới được chọn payer = 'CLIENT'.
   * - Chỉ được tạo khi công trình đang ở giai đoạn sản xuất hoặc lắp đặt.
   * - Chặn khi đã bàn giao (HANDED_OVER) hoặc đã hủy (CANCELLED).
   */
  async createExpense(
    projectId: string,
    dto: CreateProjectExpenseDto,
    userId: string,
    userRole: UserRole,
    file?: QcEvidenceFile,
  ) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, code: true, status: true },
    })
    if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')

    if (project.status === ProjectStatus.HANDED_OVER || project.status === ProjectStatus.CANCELLED) {
      throw new BadRequestException('Công trình đã kết thúc hoặc đã hủy, không thể thêm chi phí phát sinh.')
    }

    const allowedStatuses: ProjectStatus[] = [ProjectStatus.QC_PASSED]
    if (!allowedStatuses.includes(project.status)) {
      throw new BadRequestException(
        `Chỉ hoàn thành bàn giao khi công trình đã QC_PASSED (đạt lắp đặt và vệ sinh) (hiện tại: ${project.status}).`,
      )
    }

    // Phân quyền: Thợ không được tự ý gán CLIENT
    let payer = dto.payer ?? 'WORKSHOP'
    if (userRole !== UserRole.SHOP_OWNER) {
      payer = 'WORKSHOP'
    } else if (!['CLIENT', 'WORKSHOP'].includes(payer)) {
      payer = 'WORKSHOP'
    }

    let evidenceKey: string | null = null
    if (file) {
      const uploaded = await this.evidenceStorage.upload(projectId, QcEvidenceCategory.EXPENSE, file, userId)
      evidenceKey = uploaded.key
    }

    const expense = await this.prisma.projectExpense.create({
      data: {
        projectId,
        title: dto.title.trim(),
        amount: new Decimal(dto.amount),
        type: dto.type ?? ExpenseType.INCIDENTAL,
        payer,
        evidenceKey,
        createdById: userId,
      },
      include: {
        createdBy: { select: { id: true, fullName: true, role: true } },
      },
    })

    const evidenceUrl = expense.evidenceKey
      ? await this.evidenceStorage.createDownloadUrl(projectId, expense.evidenceKey)
      : null

    return {
      id: expense.id,
      projectId: expense.projectId,
      title: expense.title,
      amount: Number(expense.amount),
      type: expense.type,
      payer: expense.payer,
      evidenceKey: expense.evidenceKey,
      evidenceUrl,
      createdBy: expense.createdBy,
      createdAt: expense.createdAt,
      updatedAt: expense.updatedAt,
    }
  }

  /**
   * [CHI PHÍ PHÁT SINH] Lấy danh sách chi phí phát sinh kèm tổng kết dòng tiền
   */
  async findExpenses(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true },
    })
    if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')

    const expenses = await this.prisma.projectExpense.findMany({
      where: { projectId },
      include: {
        createdBy: { select: { id: true, fullName: true, role: true } },
      },
      orderBy: { createdAt: 'desc' },
    })

    let totalExpenses = 0
    let clientPayTotal = 0
    let workshopPayTotal = 0

    const items = await Promise.all(
      expenses.map(async (e) => {
        const amt = Number(e.amount)
        totalExpenses += amt
        if (e.payer === 'CLIENT') {
          clientPayTotal += amt
        } else {
          workshopPayTotal += amt
        }
        const evidenceUrl = e.evidenceKey
          ? await this.evidenceStorage.createDownloadUrl(projectId, e.evidenceKey)
          : null
        return {
          id: e.id,
          projectId: e.projectId,
          title: e.title,
          amount: amt,
          type: e.type,
          payer: e.payer,
          evidenceKey: e.evidenceKey,
          evidenceUrl,
          createdBy: e.createdBy,
          createdAt: e.createdAt,
          updatedAt: e.updatedAt,
        }
      }),
    )

    return {
      summary: {
        totalExpenses,
        clientPayTotal,
        workshopPayTotal,
      },
      items,
    }
  }

  /**
   * [CHI PHÍ PHÁT SINH] Chủ xưởng chỉnh sửa chi phí (đặc biệt đổi người chịu tiền WORKSHOP <-> CLIENT)
   */
  async updateExpense(projectId: string, expenseId: string, dto: UpdateProjectExpenseDto, shopOwnerId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, status: true },
    })
    if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    if (project.status === ProjectStatus.HANDED_OVER || project.status === ProjectStatus.CANCELLED) {
      throw new BadRequestException('Công trình đã kết thúc hoặc đã hủy, không thể chỉnh sửa chi phí phát sinh.')
    }

    const expense = await this.prisma.projectExpense.findUnique({
      where: { id: expenseId },
    })
    if (!expense || expense.projectId !== projectId) {
      throw new NotFoundException('Không tìm thấy khoản chi phí phát sinh')
    }

    const updated = await this.prisma.projectExpense.update({
      where: { id: expenseId },
      data: {
        ...(dto.title && { title: dto.title.trim() }),
        ...(dto.amount && { amount: new Decimal(dto.amount) }),
        ...(dto.type && { type: dto.type }),
        ...(dto.payer && { payer: dto.payer }),
      },
      include: {
        createdBy: { select: { id: true, fullName: true, role: true } },
      },
    })

    const evidenceUrl = updated.evidenceKey
      ? await this.evidenceStorage.createDownloadUrl(projectId, updated.evidenceKey)
      : null

    return {
      id: updated.id,
      projectId: updated.projectId,
      title: updated.title,
      amount: Number(updated.amount),
      type: updated.type,
      payer: updated.payer,
      evidenceKey: updated.evidenceKey,
      evidenceUrl,
      createdBy: updated.createdBy,
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
    }
  }

  /**
   * [CHI PHÍ PHÁT SINH] Xóa một khoản chi phí phát sinh
   */
  async deleteExpense(projectId: string, expenseId: string, shopOwnerId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, status: true },
    })
    if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    if (project.status === ProjectStatus.HANDED_OVER || project.status === ProjectStatus.CANCELLED) {
      throw new BadRequestException('Công trình đã kết thúc hoặc đã hủy, không thể xóa chi phí phát sinh.')
    }

    const expense = await this.prisma.projectExpense.findUnique({
      where: { id: expenseId },
    })
    if (!expense || expense.projectId !== projectId) {
      throw new NotFoundException('Không tìm thấy khoản chi phí phát sinh')
    }

    await this.prisma.projectExpense.delete({ where: { id: expenseId } })
    return { message: 'Đã xóa khoản chi phí phát sinh thành công' }
  }

  /**
   * [BÀN GIAO] Bảng tính đối soát thu tiền cuối trước khi bấm bàn giao
   * - Bảo mật: Chỉ trả materialCost, laborCost, estimatedProfit cho SHOP_OWNER
   */
  async getHandoverSettlement(projectId: string, userRole: UserRole) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
        totalQuoted: true,
        depositPaid: true,
        materialCost: true,
        laborCost: true,
        finalPaymentEvidenceKey: true,
        finalPaymentReceivedAt: true,
      },
    })
    if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')

    const finalPaymentEvidenceUrl = project.finalPaymentEvidenceKey
      ? await this.evidenceStorage.createDownloadUrl(projectId, project.finalPaymentEvidenceKey)
      : null

    const expenses = await this.prisma.projectExpense.findMany({
      where: { projectId },
      select: { amount: true, payer: true },
    })
    let clientExtraExpenses = 0
    let workshopExpenses = 0
    for (const e of expenses) {
      const amt = Number(e.amount)
      if (e.payer === 'CLIENT') {
        clientExtraExpenses += amt
      } else {
        workshopExpenses += amt
      }
    }
    const totalQuoted = Number(project.totalQuoted)
    const depositPaid = Number(project.depositPaid)
    const finalReceivableAmount =
      project.status === ProjectStatus.HANDED_OVER ? 0 : Math.max(0, totalQuoted - depositPaid + clientExtraExpenses)

    const isShopOwner = userRole === UserRole.SHOP_OWNER
    const materialCost = isShopOwner ? Number(project.materialCost) : undefined
    const laborCost = isShopOwner ? Number(project.laborCost) : undefined
    const workshopExp = isShopOwner ? workshopExpenses : undefined
    const estimatedProfit = isShopOwner
      ? totalQuoted +
        clientExtraExpenses -
        (Number(project.materialCost) + Number(project.laborCost) + workshopExpenses)
      : undefined

    return {
      projectId: project.id,
      projectCode: project.code,
      projectName: project.name,
      status: project.status,
      totalQuoted,
      depositPaid,
      clientExtraExpenses,
      finalReceivableAmount,
      finalPaymentEvidenceUrl,
      finalPaymentReceivedAt: project.finalPaymentReceivedAt,
      ...(isShopOwner && {
        materialCost,
        laborCost,
        workshopExpenses: workshopExp,
        estimatedProfit,
      }),
    }
  }

  /**
   * [HỦY ĐƠN] Hủy đơn hàng và lưu chứng từ hoàn trả cọc
   * - 0 <= refundAmount <= depositPaid (nếu depositPaid > 0)
   * - Bắt buộc bill nếu refundAmount > 0; nếu mất cọc (refundAmount = 0) thì không cần bill
   * - Đóng sạch các task đang dở của thợ
   * - Chuyển sang CANCELLED và loại khỏi doanh thu
   */
  async cancelProject(id: string, dto: CancelProjectDto, shopOwnerId: string, file?: QcEvidenceFile) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
        depositPaid: true,
        customerConfirmationPendingDepositPaid: true,
      },
    })
    if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    if (project.status === ProjectStatus.HANDED_OVER) {
      throw new BadRequestException('Công trình đã hoàn tất bàn giao, không thể hủy đơn.')
    }
    if (project.status === ProjectStatus.CANCELLED) {
      throw new BadRequestException('Công trình đã được hủy trước đó rồi.')
    }

    const depositPaid = Number(project.depositPaid) || 0
    const pendingDeposit =
      project.customerConfirmationPendingDepositPaid != null
        ? Number(project.customerConfirmationPendingDepositPaid)
        : 0
    const refundAmount = dto.refundAmount ?? 0

    if (depositPaid > 0) {
      if (refundAmount < 0 || refundAmount > depositPaid) {
        throw new BadRequestException(
          `Số tiền hoàn cọc (${refundAmount.toLocaleString('vi-VN')} đ) phải nằm trong khoảng từ 0 đ đến số tiền cọc đã nhận (${depositPaid.toLocaleString('vi-VN')} đ).`,
        )
      }
      if (refundAmount > 0 && !file) {
        throw new BadRequestException(
          'Bắt buộc phải đính kèm ảnh chứng từ (biên lai/ảnh chuyển khoản) khi hoàn lại tiền cọc cho khách.',
        )
      }
    } else {
      if (refundAmount > 0) {
        throw new BadRequestException(
          'Dự án chưa từng duyệt nhận tiền cọc chính thức vào sổ quỹ, số tiền hoàn cọc phải bằng 0.',
        )
      }
    }

    let refundEvidenceKey: string | null = null
    if (file && refundAmount > 0) {
      const uploaded = await this.evidenceStorage.upload(id, QcEvidenceCategory.CANCEL, file, shopOwnerId)
      refundEvidenceKey = uploaded.key
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const p = await tx.project.update({
        where: { id },
        data: {
          status: ProjectStatus.CANCELLED,
          customerConfirmationPendingDepositPaid: null,
          cancelReason: dto.cancelReason.trim(),
          cancelledAt: new Date(),
          cancelledById: shopOwnerId,
          refundAmount: new Decimal(refundAmount),
          refundEvidenceKey,
        },
      })

      // Đóng toàn bộ các task đang dở của thợ để không bị treo việc hay trễ hạn
      await tx.task.updateMany({
        where: {
          projectId: id,
          status: { in: [TaskStatus.TODO, TaskStatus.IN_PROGRESS, TaskStatus.REWORK] },
        },
        data: {
          status: TaskStatus.DONE,
        },
      })

      await tx.auditLog.create({
        data: {
          userId: shopOwnerId,
          action: 'CANCEL_PROJECT',
          targetEntity: 'Project',
          targetId: id,
          metaData: {
            projectCode: project.code,
            cancelReason: dto.cancelReason,
            refundAmount,
            depositPaid,
            hadPendingDeposit: pendingDeposit > 0,
          },
        },
      })

      return p
    })

    return {
      message: `Đã hủy đơn hàng ${project.code} thành công. Trạng thái công trình chuyển sang CANCELLED.`,
      project: {
        id: updated.id,
        code: updated.code,
        status: updated.status,
        cancelReason: updated.cancelReason,
        refundAmount: Number(updated.refundAmount),
        cancelledAt: updated.cancelledAt,
      },
    }
  }

  /**
   * [QC] Chuyển project từ INSTALLING → QC_PASSED khi tất cả cửa đã đạt
   * cả QC lắp đặt (siteQcStatus = PASSED) và QC vệ sinh bàn giao (handoverQcStatus = PASSED).
   * Chỉ QC_INSPECTOR (hoặc SHOP_OWNER) mới được gọi API này.
   */
  async markProjectQcPassed(id: string, inspectorId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const project = await tx.project.findUnique({
          where: { id },
          select: { id: true, code: true, status: true },
        })
        if (!project) {
          throw new NotFoundException('Không tìm thấy hồ sơ công trình')
        }
        if (project.status !== ProjectStatus.INSTALLING) {
          throw new BadRequestException(
            `Chỉ được chuyển sang QC_PASSED khi dự án đang ở trạng thái INSTALLING (hiện tại: ${project.status}).`,
          )
        }

        const totalDoors = await tx.door.count({ where: { projectId: id } })
        if (totalDoors === 0) {
          throw new BadRequestException('Dự án chưa có bộ cửa nào.')
        }

        // Kiểm tra xem có bộ cửa nào đang bị đánh giá không đạt (REJECTED) không
        const rejectedDoors = await tx.door.count({
          where: { projectId: id, siteQcStatus: QcItemStatus.REJECTED },
        })
        if (rejectedDoors > 0) {
          throw new BadRequestException(
            `Còn ${rejectedDoors}/${totalDoors} bộ cửa bị đánh giá không đạt (REJECTED), cần thợ khắc phục trước khi chuyển sang QC_PASSED.`,
          )
        }

        // Tự động đồng bộ toàn bộ cửa sang PASSED cho cả lắp đặt và vệ sinh bàn giao
        await tx.door.updateMany({
          where: { projectId: id },
          data: {
            siteQcStatus: QcItemStatus.PASSED,
            siteQcCheckedAt: new Date(),
            siteQcCheckedById: inspectorId,
            siteQcFailReason: null,
            handoverQcStatus: QcItemStatus.PASSED,
            handoverQcCheckedAt: new Date(),
            handoverQcCheckedById: inspectorId,
            handoverQcFailReason: null,
          },
        })

        // Tự động cập nhật các task thi công hiện trường (nếu chưa hoàn thành) sang DONE
        await tx.task.updateMany({
          where: {
            projectId: id,
            taskType: TaskType.ON_SITE_INSTALLATION,
            status: { not: TaskStatus.DONE },
          },
          data: {
            status: TaskStatus.DONE,
            completedAt: new Date(),
            completedQuota: 1,
          },
        })

        // Optimistic concurrency: chỉ cập nhật nếu status vẫn là INSTALLING
        const updated = await tx.project.updateMany({
          where: { id, status: ProjectStatus.INSTALLING },
          data: { status: ProjectStatus.QC_PASSED },
        })
        if (updated.count !== 1) {
          throw new ConflictException('Trạng thái dự án vừa thay đổi, hãy tải lại trang và thử lại.')
        }

        await tx.auditLog.create({
          data: {
            userId: inspectorId,
            action: 'PROJECT_QC_PASSED',
            targetEntity: 'Project',
            targetId: id,
            metaData: {
              projectCode: project.code,
              totalDoors,
              previousStatus: ProjectStatus.INSTALLING,
            },
          },
        })

        return {
          message: `Dự án ${project.code} đã đạt nghiệm thu toàn bộ. Trạng thái chuyển sang QC_PASSED.`,
          project: { id, code: project.code, status: ProjectStatus.QC_PASSED },
          totalDoors,
        }
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )
  }

  /**
   * [Luồng 5] Chủ xưởng (SHOP_OWNER) xác nhận hoàn tất nghiệm thu bàn giao công trình
   * - Điều kiện: 100% các bộ cửa của công trình phải có handoverQcStatus === PASSED.
   * - Trạng thái công trình chuyển sang HANDED_OVER.
   */
  async completeHandover(id: string, shopOwnerId: string, dto?: CompleteHandoverDto, file?: QcEvidenceFile) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: {
        id: true,
        code: true,
        status: true,
        assignedInstallers: { select: { id: true, fullName: true, phone: true } },
      },
    })
    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    if (project.status === ProjectStatus.HANDED_OVER) {
      throw new BadRequestException(`Công trình ${project.code} đã hoàn tất bàn giao trước đó rồi.`)
    }

    const allowedStatuses: ProjectStatus[] = [ProjectStatus.QC_PASSED]
    if (!allowedStatuses.includes(project.status)) {
      throw new BadRequestException(
        `Chỉ hoàn thành bàn giao khi công trình đã QC_PASSED (đạt lắp đặt và vệ sinh) (hiện tại: ${project.status}).`,
      )
    }

    const totalDoors = await this.prisma.door.count({
      where: { projectId: id },
    })
    if (totalDoors === 0) {
      throw new BadRequestException('Công trình chưa có bộ cửa nào để thực hiện bàn giao.')
    }

    const notPassedDoors = await this.prisma.door.findMany({
      where: {
        projectId: id,
        handoverQcStatus: { not: QcItemStatus.PASSED },
      },
      select: {
        id: true,
        code: true,
        handoverQcStatus: true,
      },
    })

    if (notPassedDoors.length > 0) {
      const pendingCodes = notPassedDoors.map((d) => `${d.code} (${d.handoverQcStatus})`).join(', ')
      throw new BadRequestException(
        `Không thể hoàn thành bàn giao: còn ${notPassedDoors.length}/${totalDoors} bộ cửa chưa đạt nghiệm thu vệ sinh bàn giao [${pendingCodes}]. Bắt buộc 100% các bộ cửa phải ĐẠT vệ sinh & phụ kiện.`,
      )
    }

    let finalPaymentEvidenceKey: string | null = null
    if (file) {
      const uploaded = await this.evidenceStorage.upload(id, QcEvidenceCategory.FINAL_HANDOVER, file, shopOwnerId)
      finalPaymentEvidenceKey = uploaded.key
    }

    const updatedProject = await this.prisma.$transaction(async (tx) => {
      const proj = await tx.project.update({
        where: { id },
        data: {
          status: ProjectStatus.HANDED_OVER,
          ...(finalPaymentEvidenceKey && {
            finalPaymentEvidenceKey,
            finalPaymentReceivedAt: new Date(),
            finalPaymentReceivedById: shopOwnerId,
          }),
        },
      })

      await tx.auditLog.create({
        data: {
          userId: shopOwnerId,
          action: 'COMPLETE_PROJECT_HANDOVER',
          targetEntity: 'Project',
          targetId: id,
          metaData: {
            projectCode: project.code,
            note: dto?.note ?? null,
            totalDoors,
          },
        },
      })

      return proj
    })

    void this.notificationsService
      ?.notifyProjectHandoverCompleted({
        projectCode: project.code,
        projectId: id,
        installerIds: project.assignedInstallers.map((i) => i.id),
      })
      .catch(() => undefined)

    return {
      message: `Công trình ${project.code} đã hoàn thành bàn giao (HANDED_OVER) thành công.`,
      project: {
        id: updatedProject.id,
        code: updatedProject.code,
        status: updatedProject.status,
      },
    }
  }

  /**
   * QC duyệt kính theo glassItemId (projectId lấy từ URL).
   * - glassItemIds: tấm đạt, ORDERED -> DELIVERED.
   * - failedGlasses: tấm lỗi kèm lý do + ảnh minh chứng (key B2 từ module QC), giữ ORDERED.
   * Trạng thái chỉ dựa trên DoorGlassItem.status.
   */
  async submitGlassQc(id: string, dto: SubmitGlassQcDto, inspectorId: string) {
    const passedIds = dto.glassItemIds ?? []
    const failedGlasses = dto.failedGlasses ?? []
    if (passedIds.length === 0 && failedGlasses.length === 0) {
      throw new BadRequestException('Phải gửi ít nhất một tấm kính đạt (glassItemIds) hoặc không đạt (failedGlasses).')
    }

    const failedIds = failedGlasses.map((glass) => glass.glassItemId)
    const overlappedIds = failedIds.filter((glassItemId) => passedIds.includes(glassItemId))
    if (overlappedIds.length > 0) {
      throw new BadRequestException(
        `Tấm kính không thể vừa đạt vừa không đạt trong cùng một lần gửi: ${overlappedIds.join(', ')}`,
      )
    }

    const evidenceKeys = failedGlasses.flatMap((glass) => glass.evidenceKeys)
    await this.evidenceStorage.assertEvidenceKeys(id, QcEvidenceCategory.GLASS, evidenceKeys)

    const result = await this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({
        where: { id },
        select: { id: true, code: true, status: true },
      })
      if (!project) {
        throw new NotFoundException('Không tìm thấy hồ sơ công trình')
      }
      const glassQcAllowedStatuses: ProjectStatus[] = [ProjectStatus.QUOTED, ProjectStatus.MANUFACTURING]
      if (!glassQcAllowedStatuses.includes(project.status)) {
        throw new BadRequestException('Chỉ được QC kính khi project đang ở trạng thái QUOTED hoặc MANUFACTURING.')
      }
      await this.assertQcStageStarted(tx, id, QcStage.GLASS_INSPECTION, inspectorId)
      if (!glassQcAllowedStatuses.includes(project.status)) {
        throw new BadRequestException(
          'Chỉ được QC kính khi project đang ở trạng thái QUOTED, PRODUCTION_CONFIRMED hoặc MANUFACTURING.',
        )
      }

      const allIds = [...passedIds, ...failedIds]
      const items = await tx.doorGlassItem.findMany({
        where: { id: { in: allIds }, projectId: id },
        select: {
          id: true,
          doorId: true,
          autoDoorLabel: true,
          glassLabel: true,
          componentPosition: true,
          glassType: true,
          widthMm: true,
          heightMm: true,
          quantity: true,
          status: true,
        },
      })

      const itemById = new Map(items.map((item) => [item.id, item]))
      const notInProject = allIds.filter((glassItemId) => !itemById.has(glassItemId))
      if (notInProject.length > 0) {
        throw new BadRequestException(`Các tấm kính sau không thuộc project: ${notInProject.join(', ')}`)
      }

      const notOrdered = items.filter((item) => item.status !== GlassOrderStatus.ORDERED)
      if (notOrdered.length > 0) {
        throw new BadRequestException(
          `Các tấm kính sau không ở trạng thái ORDERED: ${notOrdered.map((item) => item.glassLabel).join(', ')}`,
        )
      }

      // Tấm đạt: ORDERED -> DELIVERED
      if (passedIds.length > 0) {
        const updateResult = await tx.doorGlassItem.updateMany({
          where: { id: { in: passedIds }, projectId: id, status: GlassOrderStatus.ORDERED },
          data: { status: GlassOrderStatus.DELIVERED },
        })
        if (updateResult.count !== passedIds.length) {
          throw new BadRequestException('Trạng thái kính vừa thay đổi; hãy tải lại và thử lại.')
        }
      }

      type GlassItemRow = (typeof items)[number]
      const baseCheckItem = (item: GlassItemRow, isPassed: boolean): Prisma.InputJsonObject => ({
        glassItemId: item.id,
        glassLabel: item.glassLabel,
        position: item.componentPosition ?? 'SINGLE',
        glassType: item.glassType,
        quantity: item.quantity,
        expectedWidthMm: Number(item.widthMm),
        expectedHeightMm: Number(item.heightMm),
        isPassed,
      })
      const groupByDoor = <T extends { glassItemId: string }>(list: T[]) => {
        const map = new Map<string, T[]>()
        for (const entry of list) {
          const doorId = itemById.get(entry.glassItemId).doorId
          const group = map.get(doorId) ?? []
          group.push(entry)
          map.set(doorId, group)
        }
        return map
      }

      const passedDoors: {
        doorId: string
        doorCode: string
        qcTicketId: string
        glasses: { glassItemId: string; status: GlassOrderStatus }[]
      }[] = []
      const failedDoors: {
        doorId: string
        doorCode: string
        qcTicketId: string
        glasses: { glassItemId: string; status: GlassOrderStatus; failReason: string; evidenceKeys: string[] }[]
      }[] = []

      // Biên bản đạt: 1 QcTicket / bộ cửa
      for (const [doorId, entries] of groupByDoor(passedIds.map((glassItemId) => ({ glassItemId })))) {
        const doorItems = entries.map((entry) => itemById.get(entry.glassItemId))
        const ticket = await tx.qcTicket.create({
          data: {
            projectId: id,
            doorId,
            inspectorId,
            stage: QcStage.GLASS_INSPECTION,
            isPassed: true,
            checkItems: { glasses: doorItems.map((item) => baseCheckItem(item, true)) },
            evidenceImages: [],
          },
        })
        passedDoors.push({
          doorId,
          doorCode: doorItems[0].autoDoorLabel,
          qcTicketId: ticket.id,
          glasses: doorItems.map((item) => ({ glassItemId: item.id, status: GlassOrderStatus.DELIVERED })),
        })
      }

      // Biên bản lỗi: 1 QcTicket / bộ cửa, kèm lý do + ảnh minh chứng, kính giữ ORDERED
      for (const [doorId, entries] of groupByDoor(failedGlasses)) {
        const doorItems = entries.map((entry) => itemById.get(entry.glassItemId))
        const ticket = await tx.qcTicket.create({
          data: {
            projectId: id,
            doorId,
            inspectorId,
            stage: QcStage.GLASS_INSPECTION,
            isPassed: false,
            failReason: entries
              .map((entry) => `${itemById.get(entry.glassItemId).glassLabel}: ${entry.failReason}`)
              .join('; '),
            checkItems: {
              glasses: entries.map((entry): Prisma.InputJsonObject => ({
                ...baseCheckItem(itemById.get(entry.glassItemId), false),
                failReason: entry.failReason,
                evidenceKeys: entry.evidenceKeys,
              })),
            },
            evidenceImages: entries.flatMap((entry) => entry.evidenceKeys),
          },
        })
        failedDoors.push({
          doorId,
          doorCode: doorItems[0].autoDoorLabel,
          qcTicketId: ticket.id,
          glasses: entries.map((entry) => ({
            glassItemId: entry.glassItemId,
            status: GlassOrderStatus.ORDERED,
            failReason: entry.failReason,
            evidenceKeys: entry.evidenceKeys,
          })),
        })
      }

      const remaining = await tx.doorGlassItem.count({
        where: { projectId: id, status: { not: GlassOrderStatus.DELIVERED } },
      })
      const allGlassDelivered = remaining === 0

      await tx.auditLog.create({
        data: {
          userId: inspectorId,
          action: allGlassDelivered
            ? 'QC_ALL_PROJECT_GLASS_ACCEPTED'
            : failedIds.length > 0
              ? 'QC_PROJECT_GLASS_REJECTED'
              : 'QC_PROJECT_GLASS_INSPECTED',
          targetEntity: 'Project',
          targetId: id,
          metaData: {
            projectCode: project.code,
            passedGlassItemIds: passedIds,
            failedGlassItemIds: failedIds,
            allGlassDelivered,
          },
        },
      })

      return {
        message: allGlassDelivered
          ? 'Tất cả tấm kính đã được QC duyệt; toàn bộ kính đã chuyển sang DELIVERED.'
          : `Đã duyệt ${passedIds.length} tấm kính đạt (ORDERED -> DELIVERED), ghi nhận ${failedIds.length} tấm lỗi (vẫn ORDERED); còn ${remaining} tấm chưa DELIVERED.`,
        passedDoors,
        failedDoors,
        remainingGlassCount: remaining,
        allGlassDelivered,
        projectCode: project.code,
      }
    })

    void this.notificationsService
      ?.notifyGlassQcResult({
        allGlassDelivered: result.allGlassDelivered,
        projectCode: result.projectCode,
        projectId: id,
        passedCount: passedIds.length,
        failedCount: failedIds.length,
      })
      .catch(() => undefined)

    return result
  }

  /**
   * Chỉ cho sang READY_TO_SHIP khi có kính và mọi tấm kính (DoorGlassItem.status) đã DELIVERED.
   */
  private async assertGlassDelivered(db: Prisma.TransactionClient, projectId: string) {
    const [totalGlass, undeliveredGlass] = await Promise.all([
      db.doorGlassItem.count({ where: { projectId } }),
      db.doorGlassItem.count({ where: { projectId, status: { not: GlassOrderStatus.DELIVERED } } }),
    ])

    if (totalGlass === 0) {
      throw new BadRequestException('Dự án chưa có kính nào được đặt.')
    }
    if (undeliveredGlass > 0) {
      throw new BadRequestException(`Còn ${undeliveredGlass} tấm kính chưa DELIVERED, chưa thể chuyển READY_TO_SHIP.`)
    }
  }

  /**
   * Chuyển project sang READY_TO_SHIP sau khi mọi bộ cửa QC khung đạt và toàn bộ kính đã DELIVERED.
   */
  async markReadyToShip(id: string, inspectorId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({
        where: { id },
        select: {
          id: true,
          code: true,
          status: true,
          assignedInstallers: { select: { id: true } },
        },
      })
      if (!project) {
        throw new NotFoundException('Không tìm thấy hồ sơ công trình')
      }
      if (project.status !== ProjectStatus.MANUFACTURING) {
        throw new BadRequestException('Chỉ chuyển READY_TO_SHIP khi project đang ở trạng thái MANUFACTURING.')
      }

      await this.assertAllCutItemsQcPassed(tx, id) // MỚI: mọi thanh phải đã cắt và QC đạt
      await this.assertAllFramesReady(tx, id)
      await this.assertGlassDelivered(tx, id)

      const transition = await tx.project.updateMany({
        where: { id, status: ProjectStatus.MANUFACTURING },
        data: { status: ProjectStatus.READY_TO_SHIP },
      })
      if (transition.count !== 1) {
        throw new BadRequestException('Trạng thái project đã thay đổi; hãy tải lại trước khi thử lại.')
      }

      // MỚI: đóng task cắt nhôm còn mở
      const openCutTask = await tx.task.findFirst({
        where: { projectId: id, taskType: TaskType.CUT_ALUMINUM, status: { in: ACTIVE_TASK_STATUSES } },
        orderBy: { assignedAt: 'desc' },
      })
      if (openCutTask) {
        const doneAt = new Date()
        const wh = await loadWorkHours(tx)
        await tx.task.update({
          where: { id: openCutTask.id },
          data: {
            status: TaskStatus.DONE,
            completedAt: doneAt,
            durationSeconds: openCutTask.startedAt
              ? openCutTask.durationSeconds + workingSecondsBetween(openCutTask.startedAt, doneAt, wh)
              : openCutTask.durationSeconds,
          },
        })
      }

      await tx.auditLog.create({
        data: {
          userId: inspectorId,
          action: 'QC_PROJECT_READY_TO_SHIP',
          targetEntity: 'Project',
          targetId: id,
          metaData: { projectCode: project.code, status: ProjectStatus.READY_TO_SHIP },
        },
      })

      return {
        message: 'QC khung và kính đều đạt; project đã chuyển sang READY_TO_SHIP.',
        project: { id, code: project.code, status: ProjectStatus.READY_TO_SHIP },
        installerIds: project.assignedInstallers?.map((i) => i.id) ?? [],
      }
    })
    void this.notificationsService
      ?.notifyReadyToShip(result.project.code, id, result.installerIds)
      .catch(() => undefined)

    // Dự án xong khâu sản xuất: thợ được giải phóng, giao bù cho dự án khác còn thiếu
    void this.productionAssignment?.topUpAll().catch(() => undefined)

    return {
      message: result.message,
      project: result.project,
    }
  }

  async getProductionQcHistory(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: { id: true, code: true, status: true },
    })
    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    const [qcTickets, glassOrder] = await Promise.all([
      this.prisma.qcTicket.findMany({
        where: {
          projectId: id,
          stage: {
            in: [
              QcStage.SURVEY_INSPECTION,
              QcStage.MATERIAL_INSPECTION,
              QcStage.CUTTING_INSPECTION,
              QcStage.FRAME_INSTALLATION_INSPECTION,
              QcStage.GLASS_INSPECTION,
              QcStage.FINAL_HANDOVER,
            ],
          },
        },
        include: {
          inspector: { select: { id: true, fullName: true, phone: true } },
          door: { select: { id: true, code: true, doorType: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.glassOrder.findUnique({
        where: { projectId: id },
        select: { id: true, updatedAt: true },
      }),
    ])

    return { project, glassOrder, qcTickets: await this.withWorkers(qcTickets) }
  }

  /** Đếm đạt / lỗi của danh sách biên bản QC (dùng cho các API history theo công đoạn) */
  private summarizeQcTickets(tickets: { isPassed: boolean }[]) {
    const passedTickets = tickets.filter((t) => t.isPassed).length
    return {
      totalTickets: tickets.length,
      passedTickets,
      failedTickets: tickets.length - passedTickets,
    }
  }

  /**
   * [Luồng 1] Lịch sử biên bản QC số đo của các bộ cửa do thợ đo khảo sát (QcStage: SURVEY_INSPECTION).
   * Kèm thợ đo được phân công, trạng thái QC số đo hiện tại của từng bộ cửa.
   */
  async getSurveyQcHistory(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: {
        id: true,
        code: true,
        status: true,
        assignedTo: { select: { id: true, fullName: true, phone: true, role: true } },
      },
    })
    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    const [doors, qcTickets] = await Promise.all([
      this.prisma.door.findMany({
        where: { projectId: id },
        orderBy: { code: 'asc' },
        select: { id: true, code: true, doorType: true, surveyQcStatus: true },
      }),
      this.prisma.qcTicket.findMany({
        where: { projectId: id, stage: QcStage.SURVEY_INSPECTION },
        include: {
          door: { select: { id: true, code: true, doorType: true, rawWidth: true, rawHeight: true } },
          inspector: { select: { id: true, fullName: true, phone: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ])

    return {
      project: { id: project.id, code: project.code, status: project.status },
      assignedSurveyor: project.assignedTo,
      ...this.summarizeQcTickets(qcTickets),
      doors,
      qcTickets: await this.withWorkers(qcTickets),
    }
  }

  /**
   * Lịch sử biên bản QC kiểm tra cây nhôm của thợ cắt trước khi cắt (QcStage: MATERIAL_INSPECTION).
   * Biên bản loại này không gắn doorId; checkItems chứa ruleId, profileCode, trimMm, fabricatorNote
   * (hoặc bulkPassedRuleIds khi duyệt đạt hàng loạt).
   */
  async getMaterialQcHistory(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: {
        id: true,
        code: true,
        status: true,
        assignedFabricator: { select: { id: true, fullName: true, phone: true, role: true } },
      },
    })
    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    const qcTickets = await this.prisma.qcTicket.findMany({
      where: { projectId: id, stage: QcStage.MATERIAL_INSPECTION },
      include: {
        inspector: { select: { id: true, fullName: true, phone: true } },
      },
      orderBy: { createdAt: 'desc' },
    })

    return {
      project: { id: project.id, code: project.code, status: project.status },
      assignedFabricator: project.assignedFabricator,
      ...this.summarizeQcTickets(qcTickets),
      qcTickets: await this.withWorkers(qcTickets),
    }
  }

  /**
   * [QC / CHỦ XƯỞNG] Hàng chờ QC gom theo từng thợ.
   * Chỉ gồm bộ cửa mà thợ đã báo xong (task DONE) và chưa được QC (PENDING).
   *   - frameDoors: lắp khung (dự án MANUFACTURING)
   *   - siteDoors: thi công khung + kính (dự án INSTALLING)
   *   - cleaningDoors: vệ sinh bàn giao (dự án INSTALLING / QC_PASSED / HANDING_OVER)
   */
  async getQcWorkerQueue(query: { projectId?: string; workerId?: string }) {
    const tasks = await this.prisma.task.findMany({
      where: {
        doorId: { not: null },
        status: TaskStatus.DONE,
        ...(query.projectId && { projectId: query.projectId }),
        ...(query.workerId && { assignedToId: query.workerId }),
        OR: [
          {
            taskType: TaskType.FRAME_ASSEMBLY,
            project: { status: ProjectStatus.MANUFACTURING },
            door: { frameQcStatus: QcItemStatus.PENDING },
          },
          {
            taskType: TaskType.ON_SITE_INSTALLATION,
            project: { status: ProjectStatus.INSTALLING },
            door: { siteQcStatus: QcItemStatus.PENDING },
          },
          {
            taskType: TaskType.HANDOVER_CLEANING,
            project: { status: { in: CLEANING_PROJECT_STATUSES } },
            door: { handoverQcStatus: QcItemStatus.PENDING },
          },
        ],
      },
      include: {
        assignedTo: { select: { id: true, fullName: true, phone: true } },
        door: { select: { id: true, code: true, doorType: true } },
        project: { select: { id: true, code: true, name: true, status: true } },
      },
      orderBy: { completedAt: 'asc' }, // báo xong trước thì QC trước
    })

    const byWorker = new Map<
      string,
      {
        worker: { id: string; fullName: string; phone: string }
        frameDoors: QcWorkerQueueRow[]
        siteDoors: QcWorkerQueueRow[]
        cleaningDoors: QcWorkerQueueRow[]
      }
    >()

    for (const task of tasks) {
      if (!task.door) continue
      const group = byWorker.get(task.assignedToId) ?? {
        worker: task.assignedTo,
        frameDoors: [],
        siteDoors: [],
        cleaningDoors: [],
      }
      const row: QcWorkerQueueRow = {
        taskId: task.id,
        doorId: task.door.id,
        doorCode: task.door.code,
        doorType: task.door.doorType,
        project: task.project,
        completedAt: task.completedAt,
        dueAt: task.dueAt,
        isLate: !!task.dueAt && !!task.completedAt && task.completedAt > task.dueAt,
        reworkCount: task.reworkCount,
      }
      if (task.taskType === TaskType.FRAME_ASSEMBLY) group.frameDoors.push(row)
      else if (task.taskType === TaskType.HANDOVER_CLEANING) group.cleaningDoors.push(row)
      else group.siteDoors.push(row)
      byWorker.set(task.assignedToId, group)
    }

    const workers = [...byWorker.values()].map((g) => ({
      ...g,
      pendingFrame: g.frameDoors.length,
      pendingSite: g.siteDoors.length,
      pendingCleaning: g.cleaningDoors.length,
    }))
    return { totalWorkers: workers.length, totalPendingDoors: tasks.length, workers }
  }

  /** [QC / CHỦ XƯỞNG] Thống kê tỷ lệ QC đạt / lỗi theo từng thợ và từng công đoạn (từ QcTicket.workerId) */
  async getQcWorkerStats(query: { projectId?: string }) {
    const rows = await this.prisma.qcTicket.groupBy({
      by: ['workerId', 'stage', 'isPassed'],
      where: {
        workerId: { not: null },
        stage: {
          in: [QcStage.FRAME_INSTALLATION_INSPECTION, QcStage.ON_SITE_INSPECTION, QcStage.FINAL_HANDOVER],
        },
        ...(query.projectId && { projectId: query.projectId }),
      },
      _count: { _all: true },
    })

    const workerIds = [...new Set(rows.map((r) => r.workerId).filter((id): id is string => !!id))]
    const users = workerIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: workerIds } },
          select: { id: true, fullName: true, phone: true },
        })
      : []
    const userMap = new Map(users.map((u) => [u.id, u]))

    const stats = new Map<string, Map<QcStage, { passed: number; failed: number }>>()
    for (const r of rows) {
      if (!r.workerId) continue
      const stages = stats.get(r.workerId) ?? new Map<QcStage, { passed: number; failed: number }>()
      const stat = stages.get(r.stage) ?? { passed: 0, failed: 0 }
      if (r.isPassed) stat.passed += r._count._all
      else stat.failed += r._count._all
      stages.set(r.stage, stat)
      stats.set(r.workerId, stages)
    }

    return [...stats.entries()].map(([workerId, stages]) => ({
      worker: userMap.get(workerId) ?? { id: workerId, fullName: null, phone: null },
      stages: Object.fromEntries(
        [...stages.entries()].map(([stage, v]) => {
          const total = v.passed + v.failed
          return [stage, { ...v, total, passRate: total > 0 ? Math.round((v.passed / total) * 100) : 0 }]
        }),
      ),
    }))
  }

  async getPendingSurveyQc() {
    return this.prisma.door.findMany({
      where: {
        surveyQcStatus: SurveyQcStatus.PENDING,
        project: { status: { in: [ProjectStatus.SURVEYING, ProjectStatus.QUOTED] } },
      },
      select: {
        id: true,
        projectId: true,
        code: true,
        doorType: true,
        rawWidth: true,
        rawHeight: true,
        componentMeasurements: true,
        wallNotes: true,
        surveyQcStatus: true,
        surveyImageKey: true,
        project: {
          select: {
            id: true,
            code: true,
            name: true,
            status: true,
            surveyScheduledAt: true,
            assignedTo: { select: { id: true, fullName: true } },
          },
        },
      },
      orderBy: [{ project: { updatedAt: 'asc' } }, { code: 'asc' }],
    })
  }

  async submitSurveyQc(projectId: string, doorId: string, dto: SubmitSurveyQcDto, inspectorId: string) {
    await this.evidenceStorage.assertEvidenceKeys(projectId, QcEvidenceCategory.SURVEY, dto.evidenceKeys ?? [])

    const runTransaction = () =>
      this.prisma.$transaction(
        async (tx) => {
          const door = await tx.door.findFirst({
            where: { id: doorId, projectId },
            include: { project: { select: { id: true, code: true, status: true } } },
          })
          if (!door) {
            throw new NotFoundException('Không tìm thấy bộ cửa trong project này')
          }
          if (door.project.status !== ProjectStatus.SURVEYING && door.project.status !== ProjectStatus.QUOTED) {
            throw new BadRequestException('Chỉ QC số đo khi project đang trong giai đoạn khảo sát.')
          }
          await this.assertQcStageStarted(tx, projectId, QcStage.SURVEY_INSPECTION, inspectorId)
          if (door.surveyQcStatus !== SurveyQcStatus.PENDING) {
            throw new ConflictException('Bộ cửa không ở trạng thái chờ QC kiểm tra.')
          }

          const claimedDoor = await tx.door.updateMany({
            where: { id: doorId, projectId, surveyQcStatus: SurveyQcStatus.PENDING },
            data: { surveyQcStatus: dto.isPassed ? SurveyQcStatus.APPROVED : SurveyQcStatus.REJECTED },
          })
          if (claimedDoor.count !== 1) {
            throw new ConflictException('Trạng thái QC của bộ cửa vừa thay đổi; hãy tải lại danh sách chờ.')
          }

          const ticket = await tx.qcTicket.create({
            data: {
              projectId,
              doorId,
              inspectorId,
              stage: QcStage.SURVEY_INSPECTION,
              isPassed: dto.isPassed,
              failReason: dto.isPassed ? null : dto.failReason,
              checkItems: {
                checklist: dto.checkItems ?? {},
                measurements: {
                  rawWidth: door.rawWidth.toString(),
                  rawHeight: door.rawHeight.toString(),
                  componentMeasurements: door.componentMeasurements ?? [],
                },
              },
              evidenceImages: dto.evidenceKeys ?? [],
            },
          })

          const remainingDoors = await tx.door.count({
            where: { projectId, surveyQcStatus: { not: SurveyQcStatus.APPROVED } },
          })
          const projectStatus = remainingDoors === 0 ? ProjectStatus.QUOTED : ProjectStatus.SURVEYING
          await tx.project.updateMany({
            where: {
              id: projectId,
              status: { in: [ProjectStatus.SURVEYING, ProjectStatus.QUOTED] },
            },
            data: { status: projectStatus },
          })

          if (dto.isPassed && remainingDoors === 0) {
            const surveyTask = await tx.task.findFirst({
              where: {
                projectId,
                taskType: TaskType.SURVEY,
                status: { in: [TaskStatus.TODO, TaskStatus.IN_PROGRESS, TaskStatus.REWORK] },
              },
              orderBy: { assignedAt: 'desc' },
            })
            if (surveyTask) {
              const completedAt = new Date()
              const wh = await loadWorkHours(tx)
              await tx.task.update({
                where: { id: surveyTask.id },
                data: {
                  status: TaskStatus.DONE,
                  completedAt,
                  durationSeconds: surveyTask.startedAt
                    ? surveyTask.durationSeconds + workingSecondsBetween(surveyTask.startedAt, completedAt, wh)
                    : surveyTask.durationSeconds,
                },
              })
            }
          } else if (!dto.isPassed) {
            const surveyTask = await tx.task.findFirst({
              where: {
                projectId,
                taskType: TaskType.SURVEY,
                status: { in: [TaskStatus.TODO, TaskStatus.IN_PROGRESS, TaskStatus.REWORK] },
              },
              orderBy: { assignedAt: 'desc' },
            })
            if (surveyTask) {
              await tx.task.update({
                where: { id: surveyTask.id },
                data: {
                  status: TaskStatus.REWORK,
                  reworkCount: { increment: 1 },
                  reworkReason: dto.failReason,
                },
              })
            }
          }

          await tx.auditLog.create({
            data: {
              userId: inspectorId,
              action: dto.isPassed ? 'QC_SURVEY_PASSED' : 'QC_SURVEY_REJECTED',
              targetEntity: 'QcTicket',
              targetId: ticket.id,
              metaData: { projectId, doorId, isPassed: dto.isPassed, failReason: dto.failReason ?? null },
            },
          })

          return {
            ticket,
            projectStatus,
            projectCode: door.project.code,
            originalProjectStatus: door.project.status,
          }
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      )

    let result: Awaited<ReturnType<typeof runTransaction>> | undefined
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        result = await runTransaction()
        break
      } catch (error) {
        const isWriteConflict = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034'
        if (!isWriteConflict || attempt === 3) {
          throw error
        }
        await new Promise((resolve) => setTimeout(resolve, 50 * attempt))
      }
    }
    if (!result) {
      throw new ConflictException('Xung đột đồng thời khi lưu kết quả QC, vui lòng thử lại.')
    }

    if (result.projectStatus === ProjectStatus.QUOTED && result.originalProjectStatus !== ProjectStatus.QUOTED) {
      void this.notificationsService?.notifySurveyCompleted(result.projectCode, projectId).catch(() => undefined)
    }

    return {
      message: dto.isPassed ? 'Đã duyệt số đo bộ cửa.' : 'Đã từ chối số đo; SURVEYOR cần đo lại bộ cửa này.',
      doorId,
      surveyQcStatus: dto.isPassed ? SurveyQcStatus.APPROVED : SurveyQcStatus.REJECTED,
      projectStatus: result.projectStatus,
      qcTicket: result.ticket,
    }
  }

  /**
   * Chuyển trạng thái dự án (Có State Machine Validation & Chốt chặn QC)
   */
  async getCustomerConfirmationUploadProject(id: string, userRole: UserRole) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: { id: true, status: true },
    })
    if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    if (userRole !== UserRole.SHOP_OWNER && userRole !== UserRole.QC_INSPECTOR) {
      throw new ForbiddenException('Chỉ chủ xưởng hoặc QC_INSPECTOR mới upload được ảnh khách chốt làm.')
    }
    if (project.status !== ProjectStatus.QUOTED) {
      throw new BadRequestException('Chỉ upload minh chứng chốt làm khi project đang ở trạng thái QUOTED.')
    }
    return project
  }

  async uploadCustomerConfirmationEvidence(
    id: string,
    file: QcEvidenceFile,
    dto: UploadCustomerConfirmationEvidenceDto,
    userId: string,
    userRole: UserRole,
  ) {
    if (!Number.isFinite(dto.depositPaid) || dto.depositPaid <= 0) {
      throw new BadRequestException('Số tiền cọc phải lớn hơn 0.')
    }
    await this.getCustomerConfirmationUploadProject(id, userRole)
    const uploaded = await this.evidenceStorage.upload(id, QcEvidenceCategory.CUSTOMER_CONFIRMATION, file, userId)

    await this.prisma.$transaction(
      async (tx) => {
        const project = await tx.project.findUnique({
          where: { id },
          select: {
            id: true,
            status: true,
            customerConfirmationPendingEvidenceKeys: true,
          },
        })
        if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')
        if (project.status !== ProjectStatus.QUOTED) {
          throw new BadRequestException('Chỉ upload minh chứng chốt làm khi project đang ở trạng thái QUOTED.')
        }
        if (userRole !== UserRole.SHOP_OWNER && userRole !== UserRole.QC_INSPECTOR) {
          throw new ForbiddenException('Chỉ chủ xưởng hoặc QC_INSPECTOR mới upload được ảnh khách chốt làm.')
        }

        const currentKeys = Array.isArray(project.customerConfirmationPendingEvidenceKeys)
          ? project.customerConfirmationPendingEvidenceKeys.filter((key): key is string => typeof key === 'string')
          : []
        const updated = await tx.project.updateMany({
          where: {
            id,
            status: ProjectStatus.QUOTED,
          },
          data: {
            customerConfirmationPendingEvidenceKeys: [...new Set([...currentKeys, uploaded.key])],
            customerConfirmationPendingDepositPaid: new Decimal(dto.depositPaid),
          },
        })
        if (updated.count !== 1) {
          throw new ConflictException('Project vừa được cập nhật; vui lòng tải lại rồi upload ảnh lại.')
        }
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )
    return { ...uploaded, pendingDepositPaid: dto.depositPaid }
  }

  async confirmProduction(id: string, dto: ConfirmDepositDto, shopOwnerId: string, files: QcEvidenceFile[] = []) {
    if (dto.depositPaid !== undefined && (!Number.isFinite(dto.depositPaid) || dto.depositPaid <= 0)) {
      throw new BadRequestException('Số tiền cọc phải lớn hơn 0.')
    }
    if (files.length > 10) {
      throw new BadRequestException('Mỗi lần chốt chỉ nhận tối đa 10 ảnh.')
    }
    const providedEvidenceKeys = dto.evidenceKeys ?? []
    if (
      !Array.isArray(providedEvidenceKeys) ||
      providedEvidenceKeys.some((key) => typeof key !== 'string' || key.trim().length === 0)
    ) {
      throw new BadRequestException('Danh sách key ảnh xác nhận khách hàng không hợp lệ.')
    }

    const project = await this.prisma.project.findUnique({
      where: { id },
      select: {
        id: true,
        code: true,
        status: true,
        totalQuoted: true,
        expectedDeliveryAt: true,
        createdAt: true,
        surveyScheduledAt: true,
        installScheduledAt: true,
        hasFixedInstallTime: true,
        customerConfirmationPendingEvidenceKeys: true,
        customerConfirmationPendingDepositPaid: true,
      },
    })
    if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    if (project.status !== ProjectStatus.QUOTED) {
      throw new BadRequestException('Chỉ chốt sản xuất khi project đang ở trạng thái QUOTED.')
    }

    // 1. Phải có ngày bàn giao
    if (!project.expectedDeliveryAt) {
      throw new BadRequestException(
        'Chưa thể chốt sản xuất: project chưa có ngày bàn giao (expectedDeliveryAt). Hãy nhập ngày bàn giao trước.',
      )
    }

    // 2. Phải có tiền cọc
    const depositPaid = dto.depositPaid ?? Number(project.customerConfirmationPendingDepositPaid)
    if (!Number.isFinite(depositPaid) || depositPaid <= 0) {
      throw new BadRequestException('Chưa thể chốt sản xuất: phải có số tiền cọc lớn hơn 0.')
    }

    // 3. Phải có bằng chứng khách xác nhận làm (kiểm tra trước khi upload để không sinh ảnh mồ côi)
    const pendingValue: unknown = project.customerConfirmationPendingEvidenceKeys
    const pendingEvidenceKeys = Array.isArray(pendingValue)
      ? pendingValue.filter((key): key is string => typeof key === 'string')
      : []
    if (new Set([...pendingEvidenceKeys, ...providedEvidenceKeys]).size + files.length === 0) {
      throw new BadRequestException('Chưa thể chốt sản xuất: bắt buộc có ít nhất một ảnh xác nhận khách chốt làm.')
    }

    const uploadedEvidenceKeys: string[] = []
    for (const file of files) {
      const uploaded = await this.evidenceStorage.upload(
        id,
        QcEvidenceCategory.CUSTOMER_CONFIRMATION,
        file,
        shopOwnerId,
      )
      uploadedEvidenceKeys.push(uploaded.key)
    }
    const evidenceKeys = [...new Set([...pendingEvidenceKeys, ...providedEvidenceKeys, ...uploadedEvidenceKeys])]

    await this.evidenceStorage.assertEvidenceKeys(id, QcEvidenceCategory.CUSTOMER_CONFIRMATION, evidenceKeys)

    // Tính hạn chót xưởng, ĐƠN GẤP, snapshot cấu hình (lỗi ngày giờ sẽ báo 400 tại đây, trước khi ghi DB)
    const confirmedAt = new Date()
    const doorCountForScale = await this.prisma.door.count({ where: { projectId: id } })
    const auto = await this.productionAssignment.buildConfirmationData({
      confirmedAt,
      handoverAt: project.expectedDeliveryAt,
      hasFixedInstallTime: project.hasFixedInstallTime,
      installScheduledAt: project.installScheduledAt,
      surveyScheduledAt: project.surveyScheduledAt,
      createdAt: project.createdAt,
      doorCount: doorCountForScale,
    })

    const confirmed = await this.prisma.$transaction(
      async (tx) => {
        const [doorCount, unapprovedDoorCount] = await Promise.all([
          tx.door.count({ where: { projectId: id } }),
          tx.door.count({
            where: { projectId: id, surveyQcStatus: { not: SurveyQcStatus.APPROVED } },
          }),
        ])
        if (doorCount === 0 || unapprovedDoorCount > 0) {
          throw new BadRequestException('Chưa thể chốt sản xuất: cần có cửa và toàn bộ số đo phải được QC duyệt đạt.')
        }

        const updated = await tx.project.updateMany({
          where: { id, status: ProjectStatus.QUOTED, expectedDeliveryAt: { not: null } },
          data: {
            status: ProjectStatus.MANUFACTURING,
            depositPaid: new Decimal(depositPaid),
            productionConfirmedAt: confirmedAt,
            productionConfirmedById: shopOwnerId,
            customerConfirmationEvidenceKeys: evidenceKeys,
            customerConfirmationPendingEvidenceKeys: [],
            customerConfirmationPendingDepositPaid: null,
            ...auto.projectData,
          },
        })
        if (updated.count !== 1) {
          throw new ConflictException('Trạng thái project vừa thay đổi, hãy tải lại và thử lại')
        }

        await this.cutListService.saveProductionCutList(tx, id, shopOwnerId)

        const confirmedProject = await tx.project.findUniqueOrThrow({ where: { id } })
        await tx.auditLog.create({
          data: {
            userId: shopOwnerId,
            action: 'CONFIRM_CUSTOMER_PRODUCTION',
            targetEntity: 'Project',
            targetId: id,
            metaData: {
              projectCode: project.code,
              previousStatus: ProjectStatus.QUOTED,
              status: ProjectStatus.MANUFACTURING,
              depositPaid,
              totalQuoted: Number(project.totalQuoted),
              expectedDeliveryAt: project.expectedDeliveryAt?.toISOString() ?? null,
              evidenceKeys,
              pendingEvidenceKeys,
            },
          },
        })
        return confirmedProject
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, ...LONG_TX_OPTIONS },
    )

    // Sau khi chốt xong mới tự giao thợ cắt + QC + thợ lắp khung (lỗi không làm hỏng việc chốt)
    const productionAssignment = await this.productionAssignment.runSafely(id, shopOwnerId)

    // Chủ xưởng đã sửa tay người ở bước preview: đổi sang người đó (lỗi chỉ báo trong manualPick)
    const picked = dto.assignees
    const hasManualPick =
      !!picked && (picked.cutterId !== undefined || picked.qcId !== undefined || (picked.doors?.length ?? 0) > 0)
    const manualPick = hasManualPick
      ? await this.productionAssignment.changeAssigneesSafely(id, picked, shopOwnerId)
      : null

    return { ...confirmed, urgent: auto.evaluation, productionAssignment, manualPick }
  }

  async getCustomerConfirmation(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: {
        id: true,
        code: true,
        name: true,
        clientName: true,
        clientPhone: true,
        clientAddress: true,
        status: true,
        totalQuoted: true,
        depositPaid: true,
        productionConfirmedAt: true,
        productionConfirmedById: true,
        customerConfirmationEvidenceKeys: true,
        customerConfirmationPendingEvidenceKeys: true,
        customerConfirmationPendingDepositPaid: true,
      },
    })
    if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')

    const value: unknown = project.customerConfirmationEvidenceKeys
    const evidenceKeys = Array.isArray(value) ? value.filter((key): key is string => typeof key === 'string') : []
    const evidence = await Promise.all(
      evidenceKeys.map(async (key) => ({
        key,
        url: await this.evidenceStorage.createDownloadUrl(id, key),
        expiresInSeconds: 300,
      })),
    )
    const pendingValue: unknown = project.customerConfirmationPendingEvidenceKeys
    const pendingEvidenceKeys = Array.isArray(pendingValue)
      ? pendingValue.filter((key): key is string => typeof key === 'string')
      : []
    const pendingEvidence = await Promise.all(
      pendingEvidenceKeys.map(async (key) => ({
        key,
        url: await this.evidenceStorage.createDownloadUrl(id, key),
        expiresInSeconds: 300,
      })),
    )
    return {
      projectId: project.id,
      projectCode: project.code,
      projectName: project.name,
      status: project.status,
      customer: {
        name: project.clientName,
        phone: project.clientPhone,
        address: project.clientAddress,
      },
      totalQuoted: Number(project.totalQuoted),
      depositPaid: Number(project.depositPaid),
      pendingDepositPaid:
        project.customerConfirmationPendingDepositPaid === null
          ? null
          : Number(project.customerConfirmationPendingDepositPaid),
      productionConfirmedAt: project.productionConfirmedAt,
      productionConfirmedById: project.productionConfirmedById,
      evidence,
      pendingEvidence,
    }
  }

  async getCustomerQuote(id: string) {
    const project = await this.findOne(id)
    if (project.status !== ProjectStatus.QUOTED) {
      throw new BadRequestException('Chỉ lấy báo giá gửi khách khi project đã ở trạng thái QUOTED.')
    }

    return {
      projectId: project.id,
      projectCode: project.code,
      projectName: project.name,
      status: project.status,
      customer: {
        name: project.clientName,
        phone: project.clientPhone,
        address: project.clientAddress,
      },
      surveyScheduledAt: project.surveyScheduledAt,
      installScheduledAt: project.installScheduledAt,
      expectedDeliveryAt: project.expectedDeliveryAt,
      doors: project.doors.map((door) => ({
        code: door.code,
        doorType: door.doorType,
        system: door.system,
        systemName: door.systemName,
        aluminumColor: door.aluminumColor,
        glassType: door.glassType,
        glassName: door.glassName,
        quantity: door.quantity,
        areaM2PerDoor: door.areaM2PerDoor,
        frameTotal: door.frameTotal,
        glassTotal: door.glassTotal,
        totalDoorPrice: door.totalDoorPrice,
      })),
      totalAreaM2: project.totalAreaM2,
      subtotalQuoted: project.subtotalQuoted,
      discountType: project.discountType,
      discountValue: project.discountValue,
      discountAmount: project.discountAmount,
      totalQuoted: project.totalQuoted,
      depositPaid: project.depositPaid,
      pendingDepositPaid: project.pendingDepositPaid,
      remainingAmount: project.remainingAmount,
    }
  }

  async updateStatus(id: string, nextStatus: ProjectStatus, userRole: UserRole, userId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      include: { qcTickets: true },
    })

    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    // 1. Ma trận chuyển trạng thái hợp lệ theo enum ProjectStatus
    const VALID_TRANSITIONS: Partial<Record<ProjectStatus, ProjectStatus[]>> = {
      [ProjectStatus.SURVEYING]: [],
      [ProjectStatus.QUOTED]: [],
      [ProjectStatus.MANUFACTURING]: [ProjectStatus.READY_TO_SHIP],
      [ProjectStatus.READY_TO_SHIP]: [ProjectStatus.INSTALLING],
      [ProjectStatus.INSTALLING]: [ProjectStatus.QC_PASSED],
      [ProjectStatus.QC_PASSED]: [ProjectStatus.HANDED_OVER],
      [ProjectStatus.HANDED_OVER]: [],
      [ProjectStatus.CANCELLED]: [],
    }

    const allowedStatuses = VALID_TRANSITIONS[project.status] || []
    if (!allowedStatuses.includes(nextStatus)) {
      throw new BadRequestException(
        `Không thể chuyển từ trạng thái '${project.status}' sang '${nextStatus}'. Sai luồng quy trình!`,
      )
    }

    if (nextStatus === ProjectStatus.MANUFACTURING) {
      await this.assertAllCutItemsQcPassed(this.prisma, id)
    }

    if (nextStatus === ProjectStatus.READY_TO_SHIP) {
      await this.assertAllFramesReady(this.prisma, id)
      await this.assertGlassDelivered(this.prisma, id)
    }

    if (nextStatus === ProjectStatus.INSTALLING) {
      const unassigned = await this.prisma.door.count({
        where: {
          projectId: id,
          tasks: { none: { taskType: TaskType.ON_SITE_INSTALLATION } },
        },
      })
      if (unassigned > 0) {
        throw new BadRequestException(
          `Còn ${unassigned} bộ cửa chưa giao thợ thi công (POST /door-assignments/projects/{id}/site).`,
        )
      }
    }

    // 3. Chốt chặn QC Hiện trường: Không cho chuyển sang QC_PASSED nếu còn cửa bị REJECTED
    if (nextStatus === ProjectStatus.QC_PASSED) {
      const rejectedDoors = await this.prisma.door.count({
        where: {
          projectId: id,
          siteQcStatus: QcItemStatus.REJECTED,
        },
      })
      if (rejectedDoors > 0) {
        throw new BadRequestException(`Còn ${rejectedDoors} bộ cửa đang bị đánh giá không đạt (REJECTED)!`)
      }

      // Tự động đồng bộ cả lắp đặt và vệ sinh đạt cho toàn bộ cửa
      await this.prisma.door.updateMany({
        where: { projectId: id },
        data: {
          siteQcStatus: QcItemStatus.PASSED,
          siteQcCheckedAt: new Date(),
          siteQcCheckedById: userId,
          siteQcFailReason: null,
          handoverQcStatus: QcItemStatus.PASSED,
          handoverQcCheckedAt: new Date(),
          handoverQcCheckedById: userId,
          handoverQcFailReason: null,
        },
      })

      // Tự động cập nhật các task thi công hiện trường (nếu chưa hoàn thành) sang DONE
      await this.prisma.task.updateMany({
        where: {
          projectId: id,
          taskType: TaskType.ON_SITE_INSTALLATION,
          status: { not: TaskStatus.DONE },
        },
        data: {
          status: TaskStatus.DONE,
          completedAt: new Date(),
          completedQuota: 1,
        },
      })
    }

    let handedOverExtraData: Prisma.ProjectUpdateInput = {}
    if (nextStatus === ProjectStatus.HANDED_OVER) {
      const expenses = await this.prisma.projectExpense.findMany({
        where: { projectId: id },
        select: { amount: true, payer: true },
      })
      let clientExtra = 0
      let workshopExp = 0
      for (const e of expenses) {
        if (e.payer === 'CLIENT') clientExtra += Number(e.amount)
        else workshopExp += Number(e.amount)
      }
      const totalRevenue = Number(project.totalQuoted) + clientExtra
      const materialCost = Number(project.materialCost)
      const laborCost = Number(project.laborCost)
      const actualGrossProfit = totalRevenue - (materialCost + laborCost + workshopExp)

      handedOverExtraData = {
        depositPaid: new Decimal(totalRevenue),
        customerConfirmationPendingDepositPaid: null,
        siteExpenses: new Decimal(workshopExp),
        actualGrossProfit: new Decimal(actualGrossProfit),
      }
    }

    const updated = await this.prisma.project.update({
      where: { id },
      data: { status: nextStatus, ...handedOverExtraData },
      include: {
        assignedInstallers: { select: { id: true } },
      },
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: `TRANSITION_TO_${nextStatus}`,
        targetEntity: 'Project',
        targetId: id,
      },
    })

    void this.notificationsService
      ?.notifyProjectStatusChanged({
        projectCode: project.code,
        projectId: id,
        nextStatus,
        installerIds: updated.assignedInstallers?.map((i) => i.id),
      })
      .catch(() => undefined)

    return updated
  }

  /**
   * Cập nhật thông tin công trình
   */
  async update(id: string, dto: UpdateProjectDto, userId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
    })

    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    if (dto.code && dto.code !== project.code) {
      const existing = await this.prisma.project.findUnique({
        where: { code: dto.code },
      })
      if (existing) {
        throw new ConflictException(`Mã công trình '${dto.code}' đã được sử dụng`)
      }
    }
    // Đổi mốc thời gian: kiểm tra thứ tự cả chuỗi và không làm lệch các việc theo bộ cửa đã xếp lịch
    const scheduleTouched =
      dto.surveyScheduledAt !== undefined ||
      dto.installScheduledAt !== undefined ||
      dto.expectedDeliveryAt !== undefined
    if (scheduleTouched) {
      if (project.status === ProjectStatus.HANDED_OVER) {
        throw new BadRequestException('Công trình đã bàn giao, không thể đổi mốc thời gian.')
      }

      const productionStatuses: ProjectStatus[] = [
        ProjectStatus.MANUFACTURING,
        ProjectStatus.READY_TO_SHIP,
        ProjectStatus.INSTALLING,
      ]
      if (dto.installScheduledAt !== undefined && productionStatuses.includes(project.status)) {
        throw new BadRequestException(
          'Dự án đã chốt sản xuất, đổi giờ thi công phải dùng PATCH /install-assignment/projects/{id}/schedule (có kiểm tra trùng ca).',
        )
      }
      const nextSchedule: ProjectSchedule = {
        createdAt: project.createdAt,
        surveyScheduledAt: dto.surveyScheduledAt ? new Date(dto.surveyScheduledAt) : project.surveyScheduledAt,
        installScheduledAt: dto.installScheduledAt ? new Date(dto.installScheduledAt) : project.installScheduledAt,
        expectedDeliveryAt: dto.expectedDeliveryAt ? new Date(dto.expectedDeliveryAt) : project.expectedDeliveryAt,
      }
      assertScheduleChain(nextSchedule)
      if (nextSchedule.surveyScheduledAt && nextSchedule.expectedDeliveryAt && this.surveyAssignment) {
        await this.surveyAssignment.assertDeliveryAfterSurvey(
          nextSchedule.surveyScheduledAt,
          nextSchedule.expectedDeliveryAt,
        )
      }
      await this.assertScheduleKeepsDoorTasks(id, nextSchedule)
    }

    const updated = await this.prisma.project.update({
      where: { id },
      data: {
        ...(dto.code && { code: dto.code }),
        ...(dto.name && { name: dto.name }),
        ...(dto.clientName && { clientName: dto.clientName }),
        ...(dto.clientPhone && { clientPhone: dto.clientPhone }),
        ...(dto.clientAddress && { clientAddress: dto.clientAddress }),
        ...(dto.system !== undefined && { system: dto.system }),
        ...(dto.aluminumColor !== undefined && { aluminumColor: dto.aluminumColor.trim() || null }),
        ...(dto.surveyScheduledAt !== undefined && { surveyScheduledAt: new Date(dto.surveyScheduledAt) }),
        ...(dto.installScheduledAt !== undefined && { installScheduledAt: new Date(dto.installScheduledAt) }),
        ...(dto.expectedDeliveryAt !== undefined && {
          expectedDeliveryAt: new Date(dto.expectedDeliveryAt),
        }),
      },
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'UPDATE_PROJECT',
        targetEntity: 'Project',
        targetId: id,
        metaData: { ...dto },
      },
    })

    const shouldReassignSurvey =
      dto.surveyScheduledAt !== undefined &&
      (project.status === ProjectStatus.PENDING || project.status === ProjectStatus.SURVEYING)
    if (!shouldReassignSurvey) return updated

    const result = await this.runSurveyAutoAssign(id, userId)
    return { ...(result.project ?? updated), surveyAssignment: result.surveyAssignment }
  }

  async updateSurveyorProjectDetails(id: string, dto: UpdateSurveyorProjectDetailsDto, surveyorId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        assignedToId: true,
        createdAt: true,
        surveyScheduledAt: true,
        installScheduledAt: true,
        expectedDeliveryAt: true,
      },
    })
    if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    if (project.assignedToId !== surveyorId) {
      throw new ForbiddenException('Bạn không được phân công khảo sát công trình này')
    }
    if (project.status !== ProjectStatus.SURVEYING) {
      throw new BadRequestException('Chỉ được cập nhật thông tin khảo sát khi công trình đang ở trạng thái SURVEYING.')
    }
    if (dto.aluminumColor === undefined && dto.expectedDeliveryAt === undefined) {
      throw new BadRequestException('Cần truyền ít nhất một trường màu nhôm hoặc ngày giờ bàn giao.')
    }

    // Ngày bàn giao mới phải sau ngày hẹn thi công / hẹn đo đã đặt
    if (dto.expectedDeliveryAt !== undefined) {
      assertScheduleChain({
        createdAt: project.createdAt,
        surveyScheduledAt: project.surveyScheduledAt,
        installScheduledAt: project.installScheduledAt,
        expectedDeliveryAt: new Date(dto.expectedDeliveryAt),
      })
    }

    const activeSurveyTask = await this.prisma.task.findFirst({
      where: {
        projectId: id,
        assignedToId: surveyorId,
        taskType: TaskType.SURVEY,
        status: TaskStatus.IN_PROGRESS,
      },
      select: { id: true },
    })
    if (!activeSurveyTask) {
      throw new BadRequestException('Bạn cần bắt đầu task khảo sát trước khi cập nhật thông tin công trình.')
    }

    const updated = await this.prisma.project.update({
      where: { id },
      data: {
        ...(dto.aluminumColor !== undefined && { aluminumColor: dto.aluminumColor.trim() || null }),
        ...(dto.expectedDeliveryAt !== undefined && {
          expectedDeliveryAt: new Date(dto.expectedDeliveryAt),
        }),
      },
    })
    await this.prisma.auditLog.create({
      data: {
        userId: surveyorId,
        action: 'UPDATE_SURVEY_PROJECT_DETAILS',
        targetEntity: 'Project',
        targetId: id,
        metaData: { ...dto },
      },
    })
    return updated
  }

  /**
   * [Chủ xưởng] Xóa hồ sơ công trình
   */
  async remove(id: string, userId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      include: { doors: true },
    })

    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    const depositPaid = Number(project.depositPaid) || 0
    const pendingDeposit =
      project.customerConfirmationPendingDepositPaid != null
        ? Number(project.customerConfirmationPendingDepositPaid)
        : 0
    if (depositPaid > 0 || pendingDeposit > 0) {
      const depositDisplay = (depositPaid > 0 ? depositPaid : pendingDeposit).toLocaleString('vi-VN')
      throw new BadRequestException(
        `Công trình đã phát sinh giao dịch tiền cọc (${depositDisplay} đ). Không được phép xóa trực tiếp. Vui lòng sử dụng tính năng Hủy đơn & Hoàn cọc (POST /api/v1/projects/${id}/cancel) để lưu vết chứng từ kế toán.`,
      )
    }

    const deletableStatuses: ProjectStatus[] = [ProjectStatus.PENDING, ProjectStatus.SURVEYING]
    if (!deletableStatuses.includes(project.status)) {
      throw new BadRequestException('Công trình đã qua bước khảo sát / đã duyệt sản xuất. Không được phép xóa hồ sơ!')
    }

    await this.prisma.project.delete({
      where: { id },
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'DELETE_PROJECT',
        targetEntity: 'Project',
        targetId: id,
        metaData: { code: project.code, name: project.name },
      },
    })

    return { message: `Đã xóa thành công hồ sơ công trình ${project.code}` }
  }

  /**
   * Lấy danh sách thợ đo (SURVEYOR) khả dụng để chủ xưởng phân công
   */
  async findAvailableSurveyors() {
    return this.prisma.user.findMany({
      where: {
        role: UserRole.SURVEYOR,
        isActive: true,
      },
      select: {
        id: true,
        fullName: true,
        phone: true,
        role: true,
        isActive: true,
      },
      orderBy: { fullName: 'asc' },
    })
  }

  /**
   * Chủ xưởng xem tình trạng phân công của các thợ cắt đang hoạt động.
   * Thợ cắt được xem là bận khi còn dự án ở QUOTED (đang kiểm tra cây nhôm) hoặc PRODUCTION_CONFIRMED (đang cắt).
   */
  async findAvailableFabricators() {
    const fabricators = await this.prisma.user.findMany({
      where: {
        role: UserRole.WORKSHOP_FABRICATOR,
        isActive: true,
      },
      select: {
        id: true,
        fullName: true,
        phone: true,
        role: true,
        fabricationProjects: {
          where: {
            status: { in: FABRICATOR_ASSIGNABLE_STATUSES },
            tasks: { some: { taskType: TaskType.CUT_ALUMINUM, status: { not: TaskStatus.DONE } } },
          },
          orderBy: { updatedAt: 'desc' },
        },
      },
      orderBy: { fullName: 'asc' },
    })

    return fabricators.map(({ fabricationProjects, ...fabricator }) => ({
      ...fabricator,
      isAvailable: fabricationProjects.length === 0,
      activeProjects: fabricationProjects,
    }))
  }

  /**
   * Chủ xưởng xem tình trạng phân công của các thợ lắp / thợ thi công đang hoạt động.
   * Phân công theo TỪNG BỘ CỬA: thợ bận khi còn bộ cửa (task lắp khung / thi công) chưa xong.
   */
  async findAvailableInstallers() {
    const installers = await this.prisma.user.findMany({
      where: { role: UserRole.ON_SITE_INSTALLER, isActive: true },
      select: {
        id: true,
        fullName: true,
        phone: true,
        role: true,
        assignedTasks: {
          where: {
            doorId: { not: null },
            taskType: { in: DOOR_TASK_TYPES },
            status: { in: [TaskStatus.TODO, TaskStatus.IN_PROGRESS, TaskStatus.REWORK] },
          },
          select: {
            id: true,
            taskType: true,
            status: true,
            plannedStartAt: true,
            dueAt: true,
            project: { select: { id: true, code: true, name: true } },
            door: { select: { id: true, code: true } },
          },
          orderBy: { dueAt: 'asc' },
        },
      },
      orderBy: { fullName: 'asc' },
    })

    return installers.map(({ assignedTasks, ...installer }) => ({
      ...installer,
      isAvailable: assignedTasks.length === 0,
      activeDoorCount: assignedTasks.length,
      activeDoors: assignedTasks,
    }))
  }

  /**
   * [CHỦ XƯỞNG / QC] Bảng điều khiển quan sát toàn diện tình hình QC của tất cả dự án
   * Phân 3 nhóm:
   * 1. Sắp duyệt (upcoming): PRODUCTION_CONFIRMED, READY_TO_SHIP
   * 2. Đang duyệt (in_progress): MANUFACTURING, INSTALLING
   * 3. Đã duyệt (completed): QC_PASSED, HANDING_OVER, HANDED_OVER
   */
  async getQcOverview(query?: QueryQcOverviewDto) {
    const tab = query?.tab || QcOverviewTab.ALL
    const search = query?.search?.trim()

    // 1. Xác định tập trạng thái cần truy vấn
    const UPCOMING_STATUSES: ProjectStatus[] = [ProjectStatus.READY_TO_SHIP]
    const IN_PROGRESS_STATUSES: ProjectStatus[] = [ProjectStatus.MANUFACTURING, ProjectStatus.INSTALLING]
    const COMPLETED_STATUSES: ProjectStatus[] = [ProjectStatus.QC_PASSED, ProjectStatus.HANDED_OVER]

    const ALL_QC_RELEVANT_STATUSES = [...UPCOMING_STATUSES, ...IN_PROGRESS_STATUSES, ...COMPLETED_STATUSES]

    let targetStatuses: ProjectStatus[] = ALL_QC_RELEVANT_STATUSES
    if (tab === QcOverviewTab.UPCOMING) {
      targetStatuses = UPCOMING_STATUSES
    } else if (tab === QcOverviewTab.IN_PROGRESS) {
      targetStatuses = IN_PROGRESS_STATUSES
    } else if (tab === QcOverviewTab.COMPLETED) {
      targetStatuses = COMPLETED_STATUSES
    }

    const whereCondition: Prisma.ProjectWhereInput = {
      status: { in: targetStatuses },
    }

    if (search) {
      whereCondition.OR = [
        { code: { contains: search, mode: 'insensitive' } },
        { name: { contains: search, mode: 'insensitive' } },
        { clientName: { contains: search, mode: 'insensitive' } },
        { clientPhone: { contains: search, mode: 'insensitive' } },
      ]
    }

    const projects = await this.prisma.project.findMany({
      where: whereCondition,
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
        clientName: true,
        clientPhone: true,
        clientAddress: true,
        aluminumColor: true,
        surveyScheduledAt: true,
        installScheduledAt: true,
        expectedDeliveryAt: true,
        system: true,
        updatedAt: true,
        assignedFabricator: {
          select: { id: true, fullName: true, phone: true },
        },
        assignedInstallers: {
          select: { id: true, fullName: true, phone: true },
          orderBy: { fullName: 'asc' },
        },
        doors: {
          select: {
            id: true,
            code: true,
            frameQcStatus: true,
            siteQcStatus: true,
            handoverQcStatus: true,
          },
        },
        qcTickets: {
          select: {
            id: true,
            stage: true,
            isPassed: true,
            failReason: true,
            createdAt: true,
            inspector: {
              select: { id: true, fullName: true, phone: true },
            },
            door: {
              select: { id: true, code: true },
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 1, // Lấy biên bản QC mới nhất
        },
      },
      orderBy: { updatedAt: 'desc' },
    })

    const projectIds = projects.map((p) => p.id)

    // Lấy cutItems và glassItems riêng theo projectIds
    const [cutItems, glassItems] = await Promise.all([
      this.prisma.doorCutItem.findMany({
        where: { projectId: { in: projectIds } },
        select: {
          id: true,
          projectId: true,
          isCut: true,
          qcStatus: true,
        },
      }),
      this.prisma.doorGlassItem.findMany({
        where: { projectId: { in: projectIds } },
        select: {
          id: true,
          projectId: true,
          status: true,
        },
      }),
    ])

    const cutItemsByProject = new Map<string, typeof cutItems>()
    for (const item of cutItems) {
      const list = cutItemsByProject.get(item.projectId) ?? []
      list.push(item)
      cutItemsByProject.set(item.projectId, list)
    }

    const glassItemsByProject = new Map<string, typeof glassItems>()
    for (const item of glassItems) {
      const list = glassItemsByProject.get(item.projectId) ?? []
      list.push(item)
      glassItemsByProject.set(item.projectId, list)
    }

    // 2. Format dữ liệu từng dự án kèm metrics chi tiết
    const formattedProjects = projects.map((p) => {
      // Phân nhóm
      let group: 'upcoming' | 'in_progress' | 'completed' = 'in_progress'
      if (UPCOMING_STATUSES.includes(p.status)) {
        group = 'upcoming'
      } else if (COMPLETED_STATUSES.includes(p.status)) {
        group = 'completed'
      }

      const pCutItems = cutItemsByProject.get(p.id) ?? []
      const pGlassItems = glassItemsByProject.get(p.id) ?? []

      // 1. Thống kê QC Cắt nhôm
      const totalCutItems = pCutItems.length
      const cutPassed = pCutItems.filter((i) => i.qcStatus === QcItemStatus.PASSED).length
      const cutRejected = pCutItems.filter((i) => i.qcStatus === QcItemStatus.REJECTED).length
      const cutPending = pCutItems.filter((i) => i.qcStatus === QcItemStatus.PENDING).length
      const isCuttingFullyPassed = totalCutItems > 0 && cutPassed === totalCutItems

      // 2. Thống kê QC Khung cửa (Xưởng)
      const totalDoors = p.doors.length
      const framePassed = p.doors.filter((d) => d.frameQcStatus === QcItemStatus.PASSED).length
      const frameRejected = p.doors.filter((d) => d.frameQcStatus === QcItemStatus.REJECTED).length
      const framePending = p.doors.filter((d) => d.frameQcStatus === QcItemStatus.PENDING).length
      const isFrameFullyPassed = totalDoors > 0 && framePassed === totalDoors

      // 3. Thống kê QC Kính
      const totalGlassItems = pGlassItems.length
      const glassDelivered = pGlassItems.filter((g) => g.status === GlassOrderStatus.DELIVERED).length
      const glassOrdered = pGlassItems.filter((g) => g.status === GlassOrderStatus.ORDERED).length
      const isGlassFullyDelivered = totalGlassItems > 0 && glassDelivered === totalGlassItems

      // 4. Thống kê QC Lắp đặt hiện trường (Luồng 4)
      const sitePassed = p.doors.filter((d) => d.siteQcStatus === QcItemStatus.PASSED).length
      const siteRejected = p.doors.filter((d) => d.siteQcStatus === QcItemStatus.REJECTED).length
      const sitePending = p.doors.filter((d) => d.siteQcStatus === QcItemStatus.PENDING).length
      const isSiteFullyPassed = totalDoors > 0 && sitePassed === totalDoors

      // 5. Thống kê QC Vệ sinh bàn giao (Luồng 5)
      const handoverPassed = p.doors.filter((d) => d.handoverQcStatus === QcItemStatus.PASSED).length
      const handoverRejected = p.doors.filter((d) => d.handoverQcStatus === QcItemStatus.REJECTED).length
      const handoverPending = p.doors.filter((d) => d.handoverQcStatus === QcItemStatus.PENDING).length
      const isHandoverFullyPassed = totalDoors > 0 && handoverPassed === totalDoors

      // Xác định công đoạn hiện tại đang cần QC chú ý
      let currentQcStage = 'Chưa bắt đầu QC'
      if (p.status === ProjectStatus.MANUFACTURING) {
        if (!isCuttingFullyPassed) {
          currentQcStage = 'Đang kiểm tra QC cắt nhôm'
        } else if (!isFrameFullyPassed) {
          currentQcStage = 'Đang kiểm tra QC lắp ráp khung cửa tại xưởng'
        } else if (!isGlassFullyDelivered) {
          currentQcStage = 'Đang kiểm tra & nghiệm thu kính nhận từ nhà máy'
        } else {
          currentQcStage = 'Đã hoàn tất QC tại xưởng (Sẵn sàng đóng gói xuất xưởng)'
        }
      } else if (p.status === ProjectStatus.READY_TO_SHIP) {
        currentQcStage = 'Đã xuất xưởng (Sắp tới công trường để thi công)'
      } else if (p.status === ProjectStatus.INSTALLING) {
        if (!isSiteFullyPassed) {
          currentQcStage = `Đang thi công & QC lắp đặt hiện trường (${sitePassed}/${totalDoors} cửa đạt)`
        } else {
          currentQcStage = `Đang vệ sinh & nghiệm thu bàn giao (${handoverPassed}/${totalDoors} cửa đạt)`
        }
      } else if (p.status === ProjectStatus.QC_PASSED) {
        currentQcStage = 'Đã đạt 100% QC lắp đặt và vệ sinh, chờ chủ xưởng chốt bàn giao'
      } else if (p.status === ProjectStatus.HANDED_OVER) {
        currentQcStage = 'Đã hoàn thành bàn giao toàn diện'
      }

      return {
        id: p.id,
        code: p.code,
        name: p.name,
        status: p.status,
        group,
        client: {
          name: p.clientName,
          phone: p.clientPhone,
          address: p.clientAddress,
        },
        schedule: {
          surveyScheduledAt: p.surveyScheduledAt,
          installScheduledAt: p.installScheduledAt,
          expectedDeliveryAt: p.expectedDeliveryAt,
        },
        assignedFabricator: p.assignedFabricator,
        assignedInstallers: p.assignedInstallers,
        currentQcStage,
        qcProgress: {
          cutting: {
            total: totalCutItems,
            passed: cutPassed,
            rejected: cutRejected,
            pending: cutPending,
            isFullyPassed: isCuttingFullyPassed,
          },
          frame: {
            total: totalDoors,
            passed: framePassed,
            rejected: frameRejected,
            pending: framePending,
            isFullyPassed: isFrameFullyPassed,
          },
          glass: {
            total: totalGlassItems,
            delivered: glassDelivered,
            ordered: glassOrdered,
            isFullyDelivered: isGlassFullyDelivered,
          },
          siteInstallation: {
            total: totalDoors,
            passed: sitePassed,
            rejected: siteRejected,
            pending: sitePending,
            isFullyPassed: isSiteFullyPassed,
          },
          handover: {
            total: totalDoors,
            passed: handoverPassed,
            rejected: handoverRejected,
            pending: handoverPending,
            isFullyPassed: isHandoverFullyPassed,
          },
        },
        latestQcTicket: p.qcTickets[0] || null,
        updatedAt: p.updatedAt,
      }
    })

    // 3. Tính tổng số lượng theo từng tab để hiển thị badge số lượng trên giao diện
    const allCountQuery = await this.prisma.project.groupBy({
      by: ['status'],
      _count: { id: true },
      where: {
        status: { in: ALL_QC_RELEVANT_STATUSES },
        ...(search
          ? {
              OR: [
                { code: { contains: search, mode: 'insensitive' } },
                { name: { contains: search, mode: 'insensitive' } },
                { clientName: { contains: search, mode: 'insensitive' } },
                { clientPhone: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
    })

    let upcomingCount = 0
    let inProgressCount = 0
    let completedCount = 0

    for (const item of allCountQuery) {
      if (UPCOMING_STATUSES.includes(item.status)) {
        upcomingCount += item._count.id
      } else if (IN_PROGRESS_STATUSES.includes(item.status)) {
        inProgressCount += item._count.id
      } else if (COMPLETED_STATUSES.includes(item.status)) {
        completedCount += item._count.id
      }
    }

    return {
      summary: {
        total: upcomingCount + inProgressCount + completedCount,
        upcomingCount,
        inProgressCount,
        completedCount,
        currentTab: tab,
      },
      projects: formattedProjects,
    }
  }
}
