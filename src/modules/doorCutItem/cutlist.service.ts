/**
 * cutlist.service.ts - NGHIỆP VỤ TỐI ƯU CẮT NHÔM + CẮT / QC / RÁP TỪNG THANH
 *
 * LUỒNG:
 *   0. Số đo từng bộ cửa được BÓC TÁCH thành các thanh nhôm cần cắt bởi `buildCutItems`.
 *   0b. Dự án QUOTED: thợ cắt được giao kiểm tra cây nhôm, nhập phần hỏng theo từng loại cây (`adjustTrim`).
 *   0c. Dự án QUOTED: chủ xưởng chỉnh lưỡi cưa / số dư / chiến lược (`updateCutSettings`, `resetCutSettings`).
 *   1. Chủ xưởng chốt: QUOTED -> PRODUCTION_CONFIRMED (`confirmProduction`). Ghi DoorCutItem + CutListPlan.
 *      Điều kiện: thợ cắt đã kiểm tra MỌI loại cây (isInspected) VÀ QC đã duyệt ĐẠT MỌI loại cây (qcStatus hiệu lực = PASSED).
 *   2. PRODUCTION_CONFIRMED - THỢ CẮT: `listCutItems` lấy từng thanh (itemId) -> `markCutItemComplete` / `bulkMarkCutItems`.
 *   3. PRODUCTION_CONFIRMED - QC: `qcCutItem` / `bulkQcPassCutItems`.
 *        Đạt: qcStatus = PASSED. Lỗi: qcStatus = REJECTED, isCut = false, reworkCount + 1 (trả thợ cắt cắt lại).
 *      Khi mọi thanh PASSED, QC gọi POST /projects/:id/qc/cutting để sang MANUFACTURING (ProjectsService).
 *   4. MANUFACTURING - THỢ LẮP: `getCutItemsForAssembly` (gom theo bộ cửa) -> `markDoorAssembled`.
 *      QC khung từng bộ cửa nằm ở ProjectsService (`submitDoorFrameQc`).
 *
 * THỨ TỰ HIỂN THỊ: Loại cửa (cửa đi -> cửa sổ -> ô fix) -> Khung bao trước, Cánh sau -> mã cây nhôm.
 * Thuật toán nằm ở cutting-optimizer.ts (hàm thuần). Service này chỉ lo DB.
 */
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
  CutOptimizationStrategy,
  DoorType,
  Prisma,
  ProfileRole,
  ProjectStatus,
  QcItemStatus,
  QcStage,
  TaskStatus,
  TaskType,
  SupportedSwing,
  UserRole,
} from '@prisma/client'
import { BulkQcInspectTrimDto, QcInspectTrimDto } from './dto/qc-inspect-trim.dto'
import { PrismaService } from '../../database/prisma.service'
import { CutPieceInput, DEFAULT_KERF_MM, optimizeCutting } from '../../common/utils/cutting-optimizer'
import { AdjustTrimDto } from './dto/adjust-trim.dto'
import { BulkAdjustTrimDto } from './dto/bulk-adjust-trim.dto'
import { UpdateCutSettingsDto } from './dto/update-cut-settings.dto'
import { QcCutItemDto } from './dto/qc-cut-item.dto'
import { BulkItemIdsDto } from './dto/bulk-item-ids.dto'
import { QcEvidenceStorageService } from '../qc/qc-evidence-storage.service'
import { QcEvidenceCategory } from '../qc/dto/qc-evidence-category.enum'
import { NotificationsService } from '../notifications/notifications.service'

import { buildCutItems } from './cut-item-builder'

/** Client dùng được cho cả PrismaService thường lẫn transaction (tx) */
type Db = Prisma.TransactionClient

/** Quy hoạch động có thể chạy lâu với dự án lớn, mặc định 5s là không đủ */
const LONG_TX_OPTIONS = { maxWait: 10_000, timeout: 60_000 }

/** Số mã thanh tối đa hiện trong thông báo lỗi */
const MAX_LABELS_IN_MESSAGE = 10
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Dự án đã có sơ đồ cắt CHÍNH THỨC trong DB hay chưa.
 * SURVEYING / QUOTED: CutListPlan (nếu có) chỉ là cài đặt lưỡi cưa / số dư chủ xưởng đã chỉnh, không phải sơ đồ chính thức.
 */
const hasOfficialPlan = (status: ProjectStatus) => status !== ProjectStatus.SURVEYING && status !== ProjectStatus.QUOTED

/** Các cột trả cho danh sách (không gồm cuttingPatterns cho nhẹ) */
const SUMMARY_SELECT = {
  id: true,
  projectId: true,
  ruleId: true,
  profileCode: true,
  profileName: true,
  optimizationStrategy: true,
  totalStockBars: true,
  wastePercentage: true,
  kerfMm: true,
  pieceAllowanceMm: true,
  updatedAt: true,
} satisfies Prisma.CutListPlanSelect

/** Lưỡi cưa / số dư chủ xưởng chỉnh riêng cho 1 loại cây của 1 dự án. undefined = dùng mặc định */
interface CutSetting {
  kerfMm?: number
  pieceAllowanceMm?: number
  optimizationStrategy?: CutOptimizationStrategy
}

/** Loại cây sau khi gắn thông tin phân loại (kết quả của enrich) */
type Enriched<T> = T & {
  doorType: DoorType | null
  role: ProfileRole | null
  supportedSwing: SupportedSwing | null
  standardLengthMm: number | null
  totalPieces: number
  cutSequence: number
  trimMm: number
}

/** 1 dòng danh sách của bản XEM TRƯỚC (chưa lưu DB nên id và updatedAt là null) */
interface PreviewSummaryRow {
  id: string | null
  projectId: string
  ruleId: string
  profileCode: string
  profileName: string
  optimizationStrategy: CutOptimizationStrategy
  totalStockBars: number
  wastePercentage: number
  kerfMm: number
  pieceAllowanceMm: number
  updatedAt: Date | null
}

/** Phần thông tin phân loại cần để dựng chi tiết bản xem trước */
type PreviewMeta = Pick<
  Enriched<PreviewSummaryRow>,
  'doorType' | 'role' | 'supportedSwing' | 'standardLengthMm' | 'totalPieces' | 'cutSequence' | 'trimMm'
> & { isTrimInspected: boolean }

/** Dạng chung của 1 chi tiết cắt (từ DB hoặc từ buildCutItems) đủ để bung thành thanh */
interface CutItemLike {
  cutLengthMm: unknown
  pieceLabel: string
  cutAngleLeft?: number
  cutAngleRight?: number
  quantity: number
}

/** Khung bao cắt trước, cánh cắt sau */
const ROLE_ORDER: Record<string, number> = { FRAME: 0, SASH: 1 }
/** Cửa đi -> cửa sổ -> ô fix */
const DOOR_TYPE_ORDER: Record<string, number> = { CASEMENT_DOOR: 0, CASEMENT_WINDOW: 1, FIXED_WINDOW: 2 }
/** Giá trị không xác định (rule đã bị xóa) xếp cuối danh sách */
const UNKNOWN_ORDER = 9

@Injectable()
export class CutListService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly evidenceStorage: QcEvidenceStorageService,
    @Optional()
    @Inject(forwardRef(() => NotificationsService))
    private readonly notificationsService?: NotificationsService,
  ) {}

  /** Báo 404 nếu dự án không tồn tại, ngược lại trả trạng thái dự án (chỉ lấy cột status cho nhẹ) */
  private async getProjectStatus(projectId: string): Promise<ProjectStatus> {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { status: true } })
    if (!project) throw new NotFoundException('Không tìm thấy dự án')
    return project.status
  }

  /** Thợ cắt chỉ được xem / thao tác dự án được giao. Role khác bỏ qua (đã có @Roles ở controller). */
  private async assertFabricatorAssigned(projectId: string, userId: string, role: UserRole) {
    if (role !== UserRole.WORKSHOP_FABRICATOR) return
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { assignedFabricatorId: true },
    })
    if (!project) throw new NotFoundException('Không tìm thấy dự án')
    if (project.assignedFabricatorId !== userId) {
      throw new ForbiddenException('Bạn không được phân công cắt nhôm cho dự án này')
    }
  }

  private async assertFabricatorTaskStarted(projectId: string, userId: string) {
    const task = await this.prisma.task.findFirst({
      where: {
        projectId,
        assignedToId: userId,
        taskType: TaskType.CUT_ALUMINUM,
        status: TaskStatus.IN_PROGRESS,
      },
      select: { id: true },
    })
    if (!task) {
      throw new BadRequestException('Bạn cần bắt đầu task cắt nhôm trước khi cập nhật tiến độ cắt.')
    }
  }

  /** Bung quantity: 1 dòng chi tiết có quantity = 2 thành 2 thanh riêng, kèm góc cắt để tính hao lưỡi cưa */
  private toPieces(items: CutItemLike[]): CutPieceInput[] {
    return items.flatMap((item) =>
      Array.from({ length: item.quantity }, () => ({
        length: Number(item.cutLengthMm),
        pieceLabel: item.pieceLabel,
        cutAngleLeft: item.cutAngleLeft ?? 45,
        cutAngleRight: item.cutAngleRight ?? 45,
      })),
    )
  }

  /** Số mm hỏng/méo thợ cắt đã nhập theo từng loại cây của dự án (ruleId -> trimMm) */
  private async loadTrims(db: Db, projectId: string): Promise<Map<string, number>> {
    const rows = await db.projectProfileTrim.findMany({
      where: { projectId },
      select: { ruleId: true, trimMm: true },
    })
    return new Map(rows.map((r) => [r.ruleId, Number(r.trimMm)]))
  }

  /**
   * Lưỡi cưa / số dư / chiến lược đã lưu theo từng loại cây (ruleId -> setting), đọc từ CutListPlan trong DB.
   *   - Dự án QUOTED: chỉ có field chủ xưởng ĐÃ chỉnh (cột null = chưa chỉnh, buildPlans sẽ lấy theo danh mục / mặc định).
   *   - Dự án đã chốt: dòng CutListPlan lưu đúng số đã dùng lúc chốt.
   */
  private async loadCutSettings(db: Db, projectId: string): Promise<Map<string, CutSetting>> {
    const rows = await db.cutListPlan.findMany({
      where: { projectId },
      select: { ruleId: true, kerfMm: true, pieceAllowanceMm: true, optimizationStrategy: true },
    })
    return new Map(
      rows.map((r) => [
        r.ruleId,
        {
          optimizationStrategy: r.optimizationStrategy,
          ...(r.kerfMm !== null && { kerfMm: Number(r.kerfMm) }),
          ...(r.pieceAllowanceMm !== null && { pieceAllowanceMm: Number(r.pieceAllowanceMm) }),
        },
      ]),
    )
  }

  /** Các loại cây thợ cắt đã kiểm tra (ProjectProfileTrim.isInspected = true) */
  private async loadInspectedRuleIds(db: Db, projectId: string): Promise<Set<string>> {
    const rows = await db.projectProfileTrim.findMany({
      where: { projectId, isInspected: true },
      select: { ruleId: true },
    })
    return new Set(rows.map((r) => r.ruleId))
  }

  /** Gắn isTrimInspected (đọc từ ProjectProfileTrim.isInspected) vào từng dòng */
  private async withInspection<T extends { ruleId: string }>(db: Db, projectId: string, rows: T[]) {
    const inspected = await this.loadInspectedRuleIds(db, projectId)
    return rows.map((r) => ({ ...r, isTrimInspected: inspected.has(r.ruleId) }))
  }

  /**
   * Gắn thông tin phân loại vào từng loại cây rồi sắp xếp theo thứ tự cắt.
   * `pieceCounts` (tùy chọn): số thanh theo ruleId. Bản xem trước chưa có DoorCutItem trong DB nên phải truyền vào.
   */
  private async enrich<T extends { projectId: string; ruleId: string; profileCode: string }>(
    db: Db,
    plans: T[],
    pieceCounts?: Map<string, number>,
  ): Promise<Enriched<T>[]> {
    if (plans.length === 0) return []
    const projectId = plans[0].projectId
    const ruleIds = plans.map((p) => p.ruleId)

    const rules = await db.profileProductionRule.findMany({
      where: { id: { in: ruleIds } },
      select: { id: true, doorType: true, role: true, supportedSwing: true, standardLengthMm: true },
    })
    const ruleMap = new Map(rules.map((r) => [r.id, r]))
    const trims = await this.loadTrims(db, projectId)

    let pieceCountMap = pieceCounts
    if (!pieceCountMap) {
      const cutItems = await db.doorCutItem.findMany({
        where: { projectId, ruleId: { in: ruleIds } },
        select: { ruleId: true, quantity: true },
      })
      pieceCountMap = new Map<string, number>()
      for (const item of cutItems) {
        pieceCountMap.set(item.ruleId, (pieceCountMap.get(item.ruleId) ?? 0) + item.quantity)
      }
    }
    const counts = pieceCountMap

    return plans
      .map((p) => {
        const rule = ruleMap.get(p.ruleId)
        return {
          ...p,
          doorType: rule?.doorType ?? null,
          role: rule?.role ?? null,
          supportedSwing: rule?.supportedSwing ?? null,
          standardLengthMm: rule ? Number(rule.standardLengthMm) : null,
          totalPieces: counts.get(p.ruleId) ?? 0,
          trimMm: trims.get(p.ruleId) ?? 0,
        }
      })
      .sort(
        (a, b) =>
          (DOOR_TYPE_ORDER[a.doorType ?? ''] ?? UNKNOWN_ORDER) - (DOOR_TYPE_ORDER[b.doorType ?? ''] ?? UNKNOWN_ORDER) ||
          (ROLE_ORDER[a.role ?? ''] ?? UNKNOWN_ORDER) - (ROLE_ORDER[b.role ?? ''] ?? UNKNOWN_ORDER) ||
          a.profileCode.localeCompare(b.profileCode),
      )
      .map((p, index) => ({ ...p, cutSequence: index + 1 }))
  }

  // ===========================================================================
  // 1. BÓC TÁCH + TỐI ƯU KHI CHỐT ĐƠN (QUOTED -> PRODUCTION_CONFIRMED)
  // ===========================================================================

  /**
   * Chỉ TÍNH, KHÔNG ghi DB: bóc tách số đo các bộ cửa thành thanh nhôm rồi chạy tối ưu từng loại cây.
   *   - trim (phần hỏng) lấy từ ProjectProfileTrim, `trimOverrides` ghi đè để chạy thử.
   *   - kerf + số dư lấy theo thứ tự: `settingOverrides` (chạy thử) > cài đặt chủ xưởng đã lưu (CutListPlan khi QUOTED)
   *     > mặc định (lưỡi 3mm, số dư theo ProfileProductionRule.pieceAllowanceMm).
   */
  private async buildPlans(
    db: Db,
    projectId: string,
    trimOverrides?: Map<string, number>,
    settingOverrides?: Map<string, CutSetting>,
  ) {
    const items = await buildCutItems(db, projectId)

    const trims = await this.loadTrims(db, projectId)
    if (trimOverrides) {
      for (const [ruleId, trimMm] of trimOverrides) trims.set(ruleId, trimMm)
    }

    const settings = await this.loadCutSettings(db, projectId)
    if (settingOverrides) {
      for (const [ruleId, override] of settingOverrides) {
        settings.set(ruleId, { ...settings.get(ruleId), ...override })
      }
    }

    // Phân loại theo từng loại cây: mỗi loại có mã và chiều dài riêng, phải tối ưu riêng
    const groups = new Map<string, typeof items>()
    for (const item of items) {
      const list = groups.get(item.ruleId)
      if (list) list.push(item)
      else groups.set(item.ruleId, [item])
    }

    const rules = await db.profileProductionRule.findMany({ where: { id: { in: [...groups.keys()] } } })
    const ruleMap = new Map(rules.map((r) => [r.id, r]))

    const plans: Prisma.CutListPlanCreateManyInput[] = []
    for (const [ruleId, list] of groups) {
      const rule = ruleMap.get(ruleId)
      if (!rule) throw new NotFoundException(`Không tìm thấy loại cây nhôm ${ruleId} (đã bị xóa?)`)

      const setting = settings.get(ruleId)
      const allowanceMm = setting?.pieceAllowanceMm ?? Number(rule.pieceAllowanceMm)
      const kerfMm = setting?.kerfMm ?? DEFAULT_KERF_MM
      const optimizationStrategy = setting?.optimizationStrategy ?? CutOptimizationStrategy.MIN_STOCK_BARS
      const trimMm = trims.get(ruleId) ?? 0

      const result = optimizeCutting(this.toPieces(list), Number(rule.standardLengthMm), {
        kerfMm,
        trimMm,
        allowanceMm,
        strategy: optimizationStrategy,
      })
      plans.push({
        projectId,
        ruleId,
        profileCode: rule.profileCode,
        profileName: rule.profileName,
        totalStockBars: result.totalStockBars,
        wastePercentage: result.wastePercentage,
        cuttingPatterns: result.cuttingPatterns as unknown as Prisma.InputJsonValue,
        kerfMm,
        pieceAllowanceMm: allowanceMm,
        optimizationStrategy,
      })
    }

    // Loại cây đang được nhập trim ở lần gọi này (trimOverrides) cũng tính là đã kiểm tra
    const inspectedRuleIds = await this.loadInspectedRuleIds(db, projectId)
    if (trimOverrides) {
      for (const ruleId of trimOverrides.keys()) inspectedRuleIds.add(ruleId)
    }
    return { plans, items, inspectedRuleIds }
  }

  /**
   * Bóc tách + tối ưu + GHI DB (DoorCutItem và CutListPlan, ghi đè bản cũ).
   * buildPlans chạy TRƯỚC khi xóa CutListPlan nên đọc được cài đặt chủ xưởng đã chỉnh (khi QUOTED).
   */
  async optimizeInTx(db: Db, projectId: string) {
    const { plans, items } = await this.buildPlans(db, projectId)

    await db.doorCutItem.deleteMany({ where: { projectId } })
    await db.doorCutItem.createMany({ data: items })

    await db.cutListPlan.deleteMany({ where: { projectId } })
    await db.cutListPlan.createMany({ data: plans })
    return plans
  }

  /** Chốt đơn sản xuất: bóc tách + tối ưu + QUOTED -> PRODUCTION_CONFIRMED + AuditLog, trong 1 transaction. */
  async confirmProduction(projectId: string, userId: string) {
    let assignedFabricatorId: string | null = null
    let projectCode: string | null = null

    const result = await this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({
        where: { id: projectId },
        select: { code: true, status: true, assignedFabricatorId: true },
      })
      if (!project) throw new NotFoundException('Không tìm thấy dự án')
      if (project.status !== ProjectStatus.QUOTED) {
        throw new BadRequestException('Chỉ chốt sản xuất được khi dự án đang ở trạng thái QUOTED')
      }
      if (!project.assignedFabricatorId) {
        throw new BadRequestException('Phải giao thợ cắt và thợ cắt kiểm tra cây nhôm trước khi chốt sản xuất')
      }

      assignedFabricatorId = project.assignedFabricatorId
      projectCode = project.code

      // Kiểm tra thợ cắt đã kiểm xong cây nhôm TRƯỚC khi chạy tối ưu (tốn kém)
      const requiredRuleIds = [...new Set((await buildCutItems(tx, projectId)).map((item) => item.ruleId))]
      const inspectedBefore = await this.loadInspectedRuleIds(tx, projectId)
      const missingRuleIds = requiredRuleIds.filter((ruleId) => !inspectedBefore.has(ruleId))
      if (missingRuleIds.length > 0) {
        const missingRules = await tx.profileProductionRule.findMany({
          where: { id: { in: missingRuleIds } },
          select: { profileCode: true },
          orderBy: { profileCode: 'asc' },
        })
        throw new BadRequestException(
          `Thợ cắt chưa kiểm tra xong cây nhôm: còn ${missingRuleIds.length} loại cây chưa kiểm tra (${missingRules
            .map((r) => r.profileCode)
            .join(', ')})`,
        )
      }

      // QC phải duyệt ĐẠT việc kiểm tra của thợ cắt cho MỌI loại cây.
      // Dùng effectiveTrimQcStatus: thợ cắt kiểm lại SAU lần QC gần nhất thì kết quả QC cũ mất hiệu lực (coi như PENDING).
      const trimRows = await tx.projectProfileTrim.findMany({
        where: { projectId, ruleId: { in: requiredRuleIds } },
        select: { ruleId: true, profileCode: true, inspectedAt: true, qcStatus: true, qcCheckedAt: true },
        orderBy: { profileCode: 'asc' },
      })
      const notQcPassed = trimRows.filter((row) => this.effectiveTrimQcStatus(row) !== QcItemStatus.PASSED)
      if (notQcPassed.length > 0) {
        throw new BadRequestException(
          `QC chưa duyệt đạt việc kiểm tra cây nhôm: còn ${notQcPassed.length} loại cây (${notQcPassed
            .slice(0, MAX_LABELS_IN_MESSAGE)
            .map((r) => r.profileCode)
            .join(', ')}${notQcPassed.length > MAX_LABELS_IN_MESSAGE ? '...' : ''})`,
        )
      }

      const plans = await this.optimizeInTx(tx, projectId)

      // Đổi trạng thái có điều kiện: 2 người bấm chốt cùng lúc thì chỉ 1 người thành công
      const transition = await tx.project.updateMany({
        where: { id: projectId, status: ProjectStatus.QUOTED },
        data: { status: ProjectStatus.PRODUCTION_CONFIRMED },
      })
      if (transition.count !== 1) {
        throw new ConflictException('Trạng thái dự án vừa thay đổi, hãy tải lại và thử lại')
      }
      await tx.auditLog.create({
        data: {
          userId,
          action: 'CONFIRM_PRODUCTION',
          targetEntity: 'Project',
          targetId: projectId,
          metaData: {
            profileTypes: plans.length,
            totalStockBars: plans.reduce((sum, p) => sum + p.totalStockBars, 0),
            fabricatorInspected: true,
            trimmedProfiles: Array.from((await this.loadTrims(tx, projectId)).entries())
              .filter(([, trimMm]) => trimMm > 0)
              .map(([ruleId, trimMm]) => ({
                profileCode: plans.find((p) => p.ruleId === ruleId)?.profileCode ?? ruleId,
                trimMm,
              })),
            cutSettings: plans.map((p) => ({
              profileCode: p.profileCode,
              kerfMm: Number(p.kerfMm),
              pieceAllowanceMm: Number(p.pieceAllowanceMm),
            })),
          },
        },
      })

      const rows = await tx.cutListPlan.findMany({ where: { projectId }, select: SUMMARY_SELECT })
      const saved = await this.enrich(tx, rows)
      return this.withInspection(
        tx,
        projectId,
        saved.map((r) => ({ ...r, isPreview: false })),
      )
    }, LONG_TX_OPTIONS)

    if (projectCode) {
      void this.notificationsService
        ?.notifyCutListReady({
          fabricatorId: assignedFabricatorId,
          projectCode,
          projectId,
        })
        .catch(() => undefined)
    }

    return result
  }

  // ===========================================================================
  // 2. XEM SƠ ĐỒ CẮT (THỢ CẮT + CHỦ XƯỞNG + QC)
  // ===========================================================================

  /**
   * XEM TRƯỚC khi dự án còn QUOTED: bóc tách từ số đo các bộ cửa và chạy thuật toán, KHÔNG ghi DB.
   * Kết quả có isPreview = true, id/updatedAt/createdAt = null.
   */
  private async buildPreview(
    projectId: string,
    db: Db = this.prisma,
    trimOverrides?: Map<string, number>,
    settingOverrides?: Map<string, CutSetting>,
  ) {
    const { plans, items, inspectedRuleIds } = await this.buildPlans(db, projectId, trimOverrides, settingOverrides)
    const trims = await this.loadTrims(db, projectId)
    if (trimOverrides) {
      for (const [ruleId, trimMm] of trimOverrides) trims.set(ruleId, trimMm)
    }

    const pieceCounts = new Map<string, number>()
    for (const item of items) {
      pieceCounts.set(item.ruleId, (pieceCounts.get(item.ruleId) ?? 0) + item.quantity)
    }

    const summaries = plans.map((p): PreviewSummaryRow => ({
      id: null,
      projectId: p.projectId,
      ruleId: p.ruleId,
      profileCode: p.profileCode,
      profileName: p.profileName,
      optimizationStrategy: p.optimizationStrategy ?? CutOptimizationStrategy.MIN_STOCK_BARS,
      totalStockBars: p.totalStockBars,
      wastePercentage: Number(p.wastePercentage),
      kerfMm: Number(p.kerfMm ?? DEFAULT_KERF_MM),
      pieceAllowanceMm: Number(p.pieceAllowanceMm ?? 0),
      updatedAt: null,
    }))
    const list = (await this.enrich(db, summaries, pieceCounts)).map((r) => ({
      ...r,
      trimMm: trims.get(r.ruleId) ?? 0,
      isPreview: true,
      isTrimInspected: inspectedRuleIds.has(r.ruleId),
    }))
    return { plans, list }
  }

  /** Dựng chi tiết 1 loại cây (có cuttingPatterns) của bản xem trước */
  private toPreviewDetail(plan: Prisma.CutListPlanCreateManyInput, meta: PreviewMeta) {
    return {
      ...plan,
      id: null,
      createdAt: null,
      updatedAt: null,
      kerfMm: Number(plan.kerfMm ?? DEFAULT_KERF_MM),
      trimMm: meta.trimMm,
      doorType: meta.doorType,
      role: meta.role,
      supportedSwing: meta.supportedSwing,
      standardLengthMm: meta.standardLengthMm,
      totalPieces: meta.totalPieces,
      cutSequence: meta.cutSequence,
      isTrimInspected: meta.isTrimInspected,
      isPreview: true,
    }
  }

  /**
   * Danh sách loại cây cần cắt của dự án, đã sắp theo thứ tự cắt.
   *   - QUOTED: bản XEM TRƯỚC (isPreview = true). Đã chốt: sơ đồ đã lưu. SURVEYING: mảng rỗng.
   *   - Thợ cắt chỉ xem được dự án được giao.
   */
  async findByProject(projectId: string, userId: string, role: UserRole) {
    await this.assertFabricatorAssigned(projectId, userId, role)
    const status = await this.getProjectStatus(projectId)

    if (status === ProjectStatus.QUOTED) return (await this.buildPreview(projectId)).list
    if (!hasOfficialPlan(status)) return []

    const rows = await this.prisma.cutListPlan.findMany({ where: { projectId }, select: SUMMARY_SELECT })
    if (rows.length === 0) return []
    const saved = await this.enrich(this.prisma, rows)
    return this.withInspection(
      this.prisma,
      projectId,
      saved.map((r) => ({ ...r, isPreview: false })),
    )
  }

  /**
   * Chi tiết sơ đồ cắt (cuttingPatterns) của 1 loại cây.
   *   - SHOP_OWNER: xem được từ QUOTED trở đi.
   *   - WORKSHOP_FABRICATOR (được giao) / QC_INSPECTOR: CHỈ xem được khi dự án ở PRODUCTION_CONFIRMED.
   *   - SURVEYING: không ai xem được.
   */
  async findOne(projectId: string, ruleId: string, userId: string, role: UserRole) {
    await this.assertFabricatorAssigned(projectId, userId, role)
    const status = await this.getProjectStatus(projectId)

    if (status === ProjectStatus.SURVEYING) {
      throw new BadRequestException('Dự án còn đang khảo sát (SURVEYING), chưa có sơ đồ cắt')
    }

    if (role !== UserRole.SHOP_OWNER && status !== ProjectStatus.PRODUCTION_CONFIRMED) {
      throw new BadRequestException('Thợ cắt / QC chỉ xem được sơ đồ cắt chi tiết khi dự án ở PRODUCTION_CONFIRMED')
    }

    if (status === ProjectStatus.QUOTED) {
      const { plans, list } = await this.buildPreview(projectId)
      const plan = plans.find((p) => p.ruleId === ruleId)
      const meta = list.find((l) => l.ruleId === ruleId)
      if (!plan || !meta) {
        throw new NotFoundException('Loại cây này không nằm trong danh sách cây cần cắt của dự án')
      }
      return this.toPreviewDetail(plan, meta)
    }

    const plan = await this.prisma.cutListPlan.findUnique({ where: { projectId_ruleId: { projectId, ruleId } } })
    if (!plan) throw new NotFoundException('Loại cây này chưa có sơ đồ cắt')
    return this.enrichOne(plan)
  }

  /** Enrich 1 loại cây nhưng `cutSequence` phải đúng vị trí trong CẢ dự án, nên lấy danh sách đầy đủ rồi chọn. */
  private async enrichOne<T extends { projectId: string; ruleId: string; profileCode: string }>(plan: T) {
    const all = await this.prisma.cutListPlan.findMany({
      where: { projectId: plan.projectId },
      select: SUMMARY_SELECT,
    })
    const sequenced = await this.enrich(this.prisma, all)
    const meta = sequenced.find((s) => s.ruleId === plan.ruleId)
    const inspected = await this.loadInspectedRuleIds(this.prisma, plan.projectId)
    return {
      ...plan,
      doorType: meta?.doorType ?? null,
      role: meta?.role ?? null,
      supportedSwing: meta?.supportedSwing ?? null,
      standardLengthMm: meta?.standardLengthMm ?? null,
      totalPieces: meta?.totalPieces ?? 0,
      cutSequence: meta?.cutSequence ?? 0,
      trimMm: meta?.trimMm ?? 0,
      isTrimInspected: inspected.has(plan.ruleId),
      isPreview: false,
    }
  }

  // ===========================================================================
  // 2b. TÌNH TRẠNG KIỂM TRA CÂY NHÔM CỦA THỢ CẮT
  // ===========================================================================

  async getInspection(projectId: string, userId: string, role: UserRole) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        status: true,
        assignedFabricator: { select: { id: true, fullName: true, phone: true } },
      },
    })
    if (!project) throw new NotFoundException('Không tìm thấy dự án')
    if (role === UserRole.WORKSHOP_FABRICATOR && project.assignedFabricator?.id !== userId) {
      throw new ForbiddenException('Bạn không được phân công cắt nhôm cho dự án này')
    }

    const profileTypes =
      project.status === ProjectStatus.QUOTED
        ? (await this.buildPreview(projectId)).list.map((r) => ({
            ruleId: r.ruleId,
            profileCode: r.profileCode,
            profileName: r.profileName,
          }))
        : hasOfficialPlan(project.status)
          ? await this.prisma.cutListPlan.findMany({
              where: { projectId },
              select: { ruleId: true, profileCode: true, profileName: true },
              orderBy: { profileCode: 'asc' },
            })
          : []

    const trimRows = await this.prisma.projectProfileTrim.findMany({
      where: { projectId },
      select: { ruleId: true, trimMm: true, note: true, isInspected: true, inspectedAt: true },
    })
    const trimByRule = new Map(trimRows.map((t) => [t.ruleId, t]))

    const profiles = profileTypes.map((p) => {
      const trim = trimByRule.get(p.ruleId)
      return {
        ...p,
        isInspected: trim?.isInspected ?? false,
        trimMm: trim ? Number(trim.trimMm) : 0,
        note: trim?.note ?? null,
        inspectedAt: trim?.inspectedAt ?? null,
      }
    })
    const inspectedCount = profiles.filter((p) => p.isInspected).length
    const lastInspectedAt = profiles.reduce<Date | null>(
      (latest, p) => (p.inspectedAt && (!latest || p.inspectedAt > latest) ? p.inspectedAt : latest),
      null,
    )

    return {
      projectId,
      projectStatus: project.status,
      applicable: project.status === ProjectStatus.QUOTED,
      assignedFabricator: project.assignedFabricator,
      totalProfileTypes: profiles.length,
      inspectedProfileTypes: inspectedCount,
      completed: profiles.length > 0 && inspectedCount === profiles.length,
      lastInspectedAt,
      pendingProfiles: profiles.filter((p) => !p.isInspected),
      profiles,
    }
  }

  // ===========================================================================
  // 3. THỢ CẮT NHẬP PHẦN HỎNG / MÉO, CHẠY LẠI RIÊNG 1 LOẠI CÂY
  // ===========================================================================

  async adjustTrim(projectId: string, ruleId: string, dto: AdjustTrimDto, userId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { status: true, assignedFabricatorId: true },
    })
    if (!project) throw new NotFoundException('Không tìm thấy dự án')
    if (project.status !== ProjectStatus.QUOTED) {
      throw new BadRequestException('Chỉ nhập phần hỏng/méo của cây nhôm khi dự án đang ở QUOTED')
    }
    if (project.assignedFabricatorId !== userId) {
      throw new ForbiddenException('Bạn không được phân công cắt nhôm cho dự án này')
    }
    await this.assertFabricatorTaskStarted(projectId, userId)

    return this.adjustTrimBeforeConfirm(projectId, ruleId, dto, userId)
  }

  private async adjustTrimBeforeConfirm(projectId: string, ruleId: string, dto: AdjustTrimDto, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.project.findUnique({ where: { id: projectId }, select: { status: true } })
      if (current?.status !== ProjectStatus.QUOTED) {
        throw new ConflictException('Trạng thái dự án vừa thay đổi, hãy tải lại và thử lại')
      }

      const { plans, list } = await this.buildPreview(projectId, tx, new Map<string, number>([[ruleId, dto.trimMm]]))
      const plan = plans.find((p) => p.ruleId === ruleId)
      const meta = list.find((l) => l.ruleId === ruleId)
      if (!plan || !meta) {
        throw new NotFoundException('Loại cây này không nằm trong danh sách cây cần cắt của dự án')
      }

      const before = await tx.projectProfileTrim.findUnique({
        where: { projectId_ruleId: { projectId, ruleId } },
        select: { trimMm: true },
      })

      await tx.projectProfileTrim.upsert({
        where: { projectId_ruleId: { projectId, ruleId } },
        create: {
          projectId,
          ruleId,
          profileCode: plan.profileCode,
          trimMm: dto.trimMm,
          note: dto.note ?? null,
          inspectorId: userId,
          isInspected: true,
          inspectedAt: new Date(),
        },
        update: {
          profileCode: plan.profileCode,
          trimMm: dto.trimMm,
          note: dto.note ?? null,
          inspectorId: userId,
          isInspected: true,
          inspectedAt: new Date(),
          // Thợ cắt kiểm lại thì kết quả QC cũ không còn giá trị: về PENDING, chờ QC duyệt lại
          // (qcCheckedAt giữ nguyên để getQcInspection còn nhận ra needsReQc)
          qcStatus: QcItemStatus.PENDING,
          qcFailReason: null,
        },
      })

      await tx.auditLog.create({
        data: {
          userId,
          action: 'INSPECT_ALUMINUM_TRIM',
          targetEntity: 'Project',
          targetId: projectId,
          metaData: {
            ruleId,
            profileCode: plan.profileCode,
            trimMmBefore: before ? Number(before.trimMm) : 0,
            trimMmAfter: dto.trimMm,
            note: dto.note ?? null,
            totalStockBarsAfter: plan.totalStockBars,
          },
        },
      })

      return this.toPreviewDetail(plan, meta)
    }, LONG_TX_OPTIONS)
  }

  /** Thợ cắt kiểm tra NHIỀU loại cây trong 1 lần gọi (cây tốt gửi trimMm = 0). Tất cả hoặc không có gì. */
  async bulkAdjustTrim(projectId: string, dto: BulkAdjustTrimDto, userId: string) {
    const ruleIds = dto.items.map((i) => i.ruleId)
    if (new Set(ruleIds).size !== ruleIds.length) {
      throw new BadRequestException('ruleId bị trùng trong danh sách gửi lên.')
    }

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { status: true, assignedFabricatorId: true },
    })
    if (!project) throw new NotFoundException('Không tìm thấy dự án')
    if (project.status !== ProjectStatus.QUOTED) {
      throw new BadRequestException('Chỉ nhập phần hỏng/méo của cây nhôm khi dự án đang ở QUOTED')
    }
    if (project.assignedFabricatorId !== userId) {
      throw new ForbiddenException('Bạn không được phân công cắt nhôm cho dự án này')
    }
    await this.assertFabricatorTaskStarted(projectId, userId)

    return this.bulkAdjustTrimBeforeConfirm(projectId, dto, userId)
  }

  private async bulkAdjustTrimBeforeConfirm(projectId: string, dto: BulkAdjustTrimDto, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.project.findUnique({ where: { id: projectId }, select: { status: true } })
      if (current?.status !== ProjectStatus.QUOTED) {
        throw new ConflictException('Trạng thái dự án vừa thay đổi, hãy tải lại và thử lại')
      }

      // Chạy thử toàn bộ số trim mới; có thanh dài hơn cây khả dụng thì buildPreview ném 400 và không lưu gì
      const overrides = new Map<string, number>(dto.items.map((i) => [i.ruleId, i.trimMm]))
      const { plans, list } = await this.buildPreview(projectId, tx, overrides)

      const planByRule = new Map(plans.map((p) => [p.ruleId, p]))
      const unknown = dto.items.filter((i) => !planByRule.has(i.ruleId))
      if (unknown.length > 0) {
        throw new NotFoundException(
          `Các loại cây sau không nằm trong danh sách cây cần cắt của dự án: ${unknown
            .slice(0, MAX_LABELS_IN_MESSAGE)
            .map((i) => i.ruleId)
            .join(', ')}`,
        )
      }

      const beforeRows = await tx.projectProfileTrim.findMany({
        where: { projectId, ruleId: { in: dto.items.map((i) => i.ruleId) } },
        select: { ruleId: true, trimMm: true },
      })
      const beforeMap = new Map(beforeRows.map((r) => [r.ruleId, Number(r.trimMm)]))

      const now = new Date()
      for (const item of dto.items) {
        const profileCode = planByRule.get(item.ruleId)?.profileCode ?? item.ruleId
        await tx.projectProfileTrim.upsert({
          where: { projectId_ruleId: { projectId, ruleId: item.ruleId } },
          create: {
            projectId,
            ruleId: item.ruleId,
            profileCode,
            trimMm: item.trimMm,
            note: item.note ?? null,
            inspectorId: userId,
            isInspected: true,
            inspectedAt: now,
          },
          update: {
            profileCode,
            trimMm: item.trimMm,
            note: item.note ?? null,
            inspectorId: userId,
            isInspected: true,
            inspectedAt: now,
            // Kiểm lại thì kết quả QC cũ mất hiệu lực (giữ qcCheckedAt để nhận ra needsReQc)
            qcStatus: QcItemStatus.PENDING,
            qcFailReason: null,
          },
        })
      }

      await tx.auditLog.create({
        data: {
          userId,
          action: 'BULK_INSPECT_ALUMINUM_TRIM',
          targetEntity: 'Project',
          targetId: projectId,
          metaData: {
            count: dto.items.length,
            items: dto.items.map((i) => ({
              ruleId: i.ruleId,
              profileCode: planByRule.get(i.ruleId)?.profileCode ?? i.ruleId,
              trimMmBefore: beforeMap.get(i.ruleId) ?? 0,
              trimMmAfter: i.trimMm,
              note: i.note ?? null,
            })),
          },
        },
      })

      const updatedIds = new Set(dto.items.map((i) => i.ruleId))
      const inspectedCount = list.filter((r) => r.isTrimInspected).length
      return {
        message: `Đã kiểm tra ${dto.items.length} loại cây`,
        updatedProfiles: dto.items.length,
        summary: {
          totalProfileTypes: list.length,
          inspectedProfileTypes: inspectedCount,
          pendingProfileTypes: list.length - inspectedCount,
          allInspected: list.length > 0 && inspectedCount === list.length,
        },
        // Bản xem trước mới của các loại cây vừa cập nhật (số cây cần lấy có thể đã thay đổi)
        profiles: list.filter((r) => updatedIds.has(r.ruleId)),
      }
    }, LONG_TX_OPTIONS)
  }

  // ===========================================================================
  // 2c. QC DUYỆT VIỆC THỢ CẮT KIỂM TRA CÂY NHÔM (QUOTED, trước khi chốt sản xuất)
  // ===========================================================================

  /**
   * Trạng thái QC hiệu lực: nếu thợ cắt kiểm tra lại SAU lần QC gần nhất (inspectedAt > qcCheckedAt)
   * thì kết quả QC cũ không còn giá trị, coi như PENDING.
   */
  private effectiveTrimQcStatus(row: {
    qcStatus: QcItemStatus
    qcCheckedAt: Date | null
    inspectedAt: Date | null
  }): QcItemStatus {
    if (row.qcCheckedAt && row.inspectedAt && row.inspectedAt > row.qcCheckedAt) return QcItemStatus.PENDING
    return row.qcStatus
  }

  /** Tình trạng QC kiểm tra cây nhôm theo từng loại cây */
  async getQcInspection(projectId: string, userId: string, role: UserRole) {
    const base = await this.getInspection(projectId, userId, role)

    const rows = await this.prisma.projectProfileTrim.findMany({
      where: { projectId },
      select: {
        ruleId: true,
        inspectedAt: true,
        qcStatus: true,
        qcCheckedAt: true,
        qcCheckedById: true,
        qcFailReason: true,
      },
    })
    const byRule = new Map(rows.map((r) => [r.ruleId, r]))

    const checkerIds = [...new Set(rows.map((r) => r.qcCheckedById).filter((id): id is string => !!id))]
    const checkers = checkerIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: checkerIds } },
          select: { id: true, fullName: true, phone: true },
        })
      : []
    const checkerMap = new Map(checkers.map((u) => [u.id, u]))

    const profiles = base.profiles.map((p) => {
      const row = byRule.get(p.ruleId)
      const qcStatus = p.isInspected && row ? this.effectiveTrimQcStatus(row) : QcItemStatus.PENDING
      return {
        ruleId: p.ruleId,
        profileCode: p.profileCode,
        profileName: p.profileName,
        isInspected: p.isInspected,
        trimMm: p.trimMm,
        note: p.note,
        inspectedAt: p.inspectedAt,
        qcStatus,
        qcCheckedAt: row?.qcCheckedAt ?? null,
        qcFailReason: qcStatus === QcItemStatus.REJECTED ? (row?.qcFailReason ?? null) : null,
        qcCheckedBy: row?.qcCheckedById ? (checkerMap.get(row.qcCheckedById) ?? null) : null,
        // Thợ cắt đã kiểm lại sau lần QC trước nên cần QC lại
        needsReQc: !!row?.qcCheckedAt && p.isInspected && qcStatus === QcItemStatus.PENDING,
        // QC chỉ duyệt được khi thợ cắt đã kiểm
        canQc: base.applicable && p.isInspected,
      }
    })

    const total = profiles.length
    const passed = profiles.filter((p) => p.qcStatus === QcItemStatus.PASSED && p.isInspected).length
    const rejected = profiles.filter((p) => p.qcStatus === QcItemStatus.REJECTED && p.isInspected).length
    const awaitingFabricator = profiles.filter((p) => !p.isInspected).length
    const awaitingQc = profiles.filter((p) => p.isInspected && p.qcStatus === QcItemStatus.PENDING).length

    return {
      projectId,
      projectStatus: base.projectStatus,
      applicable: base.applicable,
      assignedFabricator: base.assignedFabricator,
      summary: {
        totalProfileTypes: total,
        awaitingFabricator,
        awaitingQc,
        qcPassed: passed,
        qcRejected: rejected,
        allQcPassed: total > 0 && passed === total,
      },
      pendingQcProfiles: profiles.filter((p) => p.isInspected && p.qcStatus === QcItemStatus.PENDING),
      profiles,
    }
  }

  /** QC duyệt (đạt / lỗi) việc thợ cắt kiểm tra 1 loại cây nhôm */
  async qcInspectTrim(projectId: string, ruleId: string, dto: QcInspectTrimDto, inspectorId: string) {
    await this.evidenceStorage.assertEvidenceKeys(projectId, QcEvidenceCategory.CUTTING, dto.evidenceKeys ?? [])

    const result = await this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({
        where: { id: projectId },
        select: { id: true, code: true, status: true, assignedFabricatorId: true },
      })
      if (!project) throw new NotFoundException('Không tìm thấy dự án')
      if (project.status !== ProjectStatus.QUOTED) {
        throw new BadRequestException('Chỉ QC kiểm tra cây nhôm khi dự án đang ở trạng thái QUOTED')
      }

      const trim = await tx.projectProfileTrim.findUnique({
        where: { projectId_ruleId: { projectId, ruleId } },
      })
      if (!trim || !trim.isInspected) {
        throw new BadRequestException('Thợ cắt chưa kiểm tra loại cây này, QC chưa duyệt được')
      }

      // Điều kiện inspectedAt: nếu thợ cắt vừa kiểm lại trong lúc QC đang bấm thì báo xung đột
      const updated = await tx.projectProfileTrim.updateMany({
        where: { id: trim.id, inspectedAt: trim.inspectedAt },
        data: {
          qcStatus: dto.isPassed ? QcItemStatus.PASSED : QcItemStatus.REJECTED,
          qcCheckedAt: new Date(),
          qcCheckedById: inspectorId,
          qcFailReason: dto.isPassed ? null : dto.failReason,
        },
      })
      if (updated.count !== 1) {
        throw new ConflictException('Thợ cắt vừa cập nhật loại cây này, hãy tải lại và QC lại')
      }

      const ticket = await tx.qcTicket.create({
        data: {
          projectId,
          inspectorId,
          stage: QcStage.MATERIAL_INSPECTION,
          isPassed: dto.isPassed,
          failReason: dto.isPassed ? null : dto.failReason,
          checkItems: {
            ruleId,
            profileCode: trim.profileCode,
            trimMm: Number(trim.trimMm),
            fabricatorNote: trim.note,
          },
          evidenceImages: dto.evidenceKeys ?? [],
        },
      })

      await tx.auditLog.create({
        data: {
          userId: inspectorId,
          action: dto.isPassed ? 'QC_ALUMINUM_INSPECTION_PASSED' : 'QC_ALUMINUM_INSPECTION_REJECTED',
          targetEntity: 'Project',
          targetId: projectId,
          metaData: {
            ruleId,
            profileCode: trim.profileCode,
            trimMm: Number(trim.trimMm),
            qcTicketId: ticket.id,
            failReason: dto.failReason ?? null,
          },
        },
      })

      return { profileCode: trim.profileCode, qcTicketId: ticket.id }
    }, LONG_TX_OPTIONS)

    const overview = await this.getQcInspection(projectId, inspectorId, UserRole.QC_INSPECTOR)
    return {
      message: dto.isPassed
        ? `QC đạt kiểm tra cây ${result.profileCode}`
        : `QC không đạt cây ${result.profileCode}, đã trả thợ cắt kiểm tra lại`,
      ruleId,
      profileCode: result.profileCode,
      qcStatus: dto.isPassed ? QcItemStatus.PASSED : QcItemStatus.REJECTED,
      qcTicketId: result.qcTicketId,
      summary: overview.summary,
    }
  }

  /** QC duyệt ĐẠT nhiều loại cây cùng lúc (mọi loại cây phải đã được thợ cắt kiểm tra) */
  async bulkQcInspectTrimPass(projectId: string, dto: BulkQcInspectTrimDto, inspectorId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({ where: { id: projectId }, select: { status: true } })
      if (!project) throw new NotFoundException('Không tìm thấy dự án')
      if (project.status !== ProjectStatus.QUOTED) {
        throw new BadRequestException('Chỉ QC kiểm tra cây nhôm khi dự án đang ở trạng thái QUOTED')
      }

      const trims = await tx.projectProfileTrim.findMany({
        where: { projectId, ruleId: { in: dto.ruleIds } },
      })
      const found = new Set(trims.map((t) => t.ruleId))
      const missing = dto.ruleIds.filter((id) => !found.has(id))
      if (missing.length > 0) {
        throw new BadRequestException(
          `Thợ cắt chưa kiểm tra các loại cây (ruleId): ${missing.slice(0, MAX_LABELS_IN_MESSAGE).join(', ')}`,
        )
      }
      const notInspected = trims.filter((t) => !t.isInspected)
      if (notInspected.length > 0) {
        throw new BadRequestException(
          `Thợ cắt chưa kiểm tra: ${notInspected
            .slice(0, MAX_LABELS_IN_MESSAGE)
            .map((t) => t.profileCode)
            .join(', ')}`,
        )
      }

      const now = new Date()
      for (const t of trims) {
        const updated = await tx.projectProfileTrim.updateMany({
          where: { id: t.id, inspectedAt: t.inspectedAt },
          data: {
            qcStatus: QcItemStatus.PASSED,
            qcCheckedAt: now,
            qcCheckedById: inspectorId,
            qcFailReason: null,
          },
        })
        if (updated.count !== 1) {
          throw new ConflictException(`Loại cây ${t.profileCode} vừa được thợ cắt cập nhật, hãy tải lại và thử lại`)
        }
      }

      const ticket = await tx.qcTicket.create({
        data: {
          projectId,
          inspectorId,
          stage: QcStage.MATERIAL_INSPECTION,
          isPassed: true,
          checkItems: {
            bulkPassedRuleIds: dto.ruleIds,
            profiles: trims.map((t) => ({ profileCode: t.profileCode, trimMm: Number(t.trimMm) })),
            count: trims.length,
          },
          evidenceImages: [],
        },
      })
      await tx.auditLog.create({
        data: {
          userId: inspectorId,
          action: 'QC_ALUMINUM_INSPECTION_BULK_PASSED',
          targetEntity: 'Project',
          targetId: projectId,
          metaData: { count: trims.length, qcTicketId: ticket.id, ruleIds: dto.ruleIds },
        },
      })
      return { count: trims.length, qcTicketId: ticket.id }
    }, LONG_TX_OPTIONS)

    const overview = await this.getQcInspection(projectId, inspectorId, UserRole.QC_INSPECTOR)
    return {
      message: `Đã duyệt đạt ${result.count} loại cây`,
      passedProfiles: result.count,
      qcTicketId: result.qcTicketId,
      summary: overview.summary,
    }
  }

  // ===========================================================================
  // 4. CHỦ XƯỞNG CHỈNH LƯỠI CƯA / SỐ DƯ MONG MUỐN, CHẠY LẠI THUẬT TOÁN
  // ===========================================================================

  async updateCutSettings(projectId: string, ruleId: string, dto: UpdateCutSettingsDto, userId: string) {
    if (dto.kerfMm === undefined && dto.pieceAllowanceMm === undefined && dto.optimizationStrategy === undefined) {
      throw new BadRequestException('Phải truyền ít nhất một field: kerfMm, pieceAllowanceMm hoặc optimizationStrategy')
    }
    const override: CutSetting = {
      ...(dto.kerfMm !== undefined && { kerfMm: dto.kerfMm }),
      ...(dto.pieceAllowanceMm !== undefined && { pieceAllowanceMm: dto.pieceAllowanceMm }),
      ...(dto.optimizationStrategy !== undefined && { optimizationStrategy: dto.optimizationStrategy }),
    }

    return this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({ where: { id: projectId }, select: { status: true } })
      if (!project) throw new NotFoundException('Không tìm thấy dự án')
      if (project.status !== ProjectStatus.QUOTED) {
        throw new BadRequestException('Chỉ chỉnh lưỡi cưa / số dư khi dự án đang ở trạng thái QUOTED')
      }

      const before = (await this.loadCutSettings(tx, projectId)).get(ruleId)

      const { plans, list } = await this.buildPreview(projectId, tx, undefined, new Map([[ruleId, override]]))
      const plan = plans.find((p) => p.ruleId === ruleId)
      const meta = list.find((l) => l.ruleId === ruleId)
      if (!plan || !meta) {
        throw new NotFoundException('Loại cây này không nằm trong danh sách cây cần cắt của dự án')
      }

      const storedKerf = override.kerfMm ?? before?.kerfMm ?? null
      const storedAllowance = override.pieceAllowanceMm ?? before?.pieceAllowanceMm ?? null
      await tx.cutListPlan.upsert({
        where: { projectId_ruleId: { projectId, ruleId } },
        create: { ...plan, kerfMm: storedKerf, pieceAllowanceMm: storedAllowance },
        update: {
          kerfMm: storedKerf,
          pieceAllowanceMm: storedAllowance,
          optimizationStrategy: plan.optimizationStrategy,
          totalStockBars: plan.totalStockBars,
          wastePercentage: plan.wastePercentage,
          cuttingPatterns: plan.cuttingPatterns,
        },
      })

      await tx.auditLog.create({
        data: {
          userId,
          action: 'UPDATE_CUT_SETTINGS',
          targetEntity: 'Project',
          targetId: projectId,
          metaData: {
            ruleId,
            profileCode: plan.profileCode,
            kerfMmBefore: before?.kerfMm ?? null,
            pieceAllowanceMmBefore: before?.pieceAllowanceMm ?? null,
            kerfMmAfter: Number(plan.kerfMm),
            pieceAllowanceMmAfter: Number(plan.pieceAllowanceMm),
            optimizationStrategyBefore: before?.optimizationStrategy ?? CutOptimizationStrategy.MIN_STOCK_BARS,
            optimizationStrategyAfter: plan.optimizationStrategy,
            totalStockBarsAfter: plan.totalStockBars,
            wastePercentageAfter: Number(plan.wastePercentage),
          },
        },
      })

      return this.toPreviewDetail(plan, meta)
    }, LONG_TX_OPTIONS)
  }

  async resetCutSettings(projectId: string, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({ where: { id: projectId }, select: { status: true } })
      if (!project) throw new NotFoundException('Không tìm thấy dự án')
      if (project.status !== ProjectStatus.QUOTED) {
        throw new BadRequestException('Chỉ reset sơ đồ khi dự án đang ở trạng thái QUOTED')
      }

      const cleared = await tx.cutListPlan.deleteMany({ where: { projectId } })
      // Reset toàn bộ: MỌI loại cây của dự án về trạng thái chưa kiểm tra.
      // Thợ cắt phải kiểm lại từng cây và QC phải duyệt lại từng cây trước khi chốt sản xuất.
      const trimmed = await tx.projectProfileTrim.updateMany({
        where: { projectId },
        data: {
          trimMm: 0,
          note: null,
          isInspected: false,
          inspectedAt: null,
          qcStatus: QcItemStatus.PENDING,
          qcFailReason: null,
          qcCheckedAt: null,
          qcCheckedById: null,
        },
      })

      const { list } = await this.buildPreview(projectId, tx)

      await tx.auditLog.create({
        data: {
          userId,
          action: 'RESET_CUT_SETTINGS',
          targetEntity: 'Project',
          targetId: projectId,
          metaData: { clearedSettings: cleared.count, clearedTrims: trimmed.count },
        },
      })
      return list
    }, LONG_TX_OPTIONS)
  }

  // ===========================================================================
  // 5. CẮT TỪNG THANH (DoorCutItem): THỢ CẮT LẤY DANH SÁCH, ĐÁNH DẤU CẮT XONG
  // ===========================================================================

  /**
   * Danh sách từng thanh cần cắt (DoorCutItem) kèm itemId và trạng thái cắt / QC.
   * Thợ cắt (được giao), QC và chủ xưởng dùng. Chỉ khi dự án đã chốt sản xuất.
   */
  async listCutItems(projectId: string, userId: string, role: UserRole) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, code: true, status: true, assignedFabricatorId: true },
    })
    if (!project) throw new NotFoundException('Không tìm thấy dự án')
    if (role === UserRole.WORKSHOP_FABRICATOR && project.assignedFabricatorId !== userId) {
      throw new ForbiddenException('Bạn không được phân công cắt nhôm cho dự án này')
    }
    if (!hasOfficialPlan(project.status)) {
      throw new BadRequestException('Dự án chưa chốt sản xuất, chưa có danh sách thanh cắt')
    }

    const [items, qcTickets] = await Promise.all([
      this.prisma.doorCutItem.findMany({
        where: { projectId },
        orderBy: [{ profileCode: 'asc' }, { autoDoorLabel: 'asc' }, { pieceLabel: 'asc' }],
        select: {
          id: true,
          doorId: true,
          autoDoorLabel: true,
          pieceLabel: true,
          componentPosition: true,
          partName: true,
          profileCode: true,
          profileName: true,
          cutLengthMm: true,
          cutAngleLeft: true,
          cutAngleRight: true,
          quantity: true,
          isCut: true,
          cutAt: true,
          reworkCount: true,
          qcStatus: true,
          qcFailReason: true,
          isAssembled: true,
        },
      }),
      this.prisma.qcTicket.findMany({
        where: { projectId, stage: QcStage.CUTTING_INSPECTION },
        include: { inspector: { select: { id: true, fullName: true, phone: true } } },
        orderBy: { createdAt: 'desc' },
      }),
    ])

    const qcPassed = items.filter((i) => i.qcStatus === QcItemStatus.PASSED).length
    const qcTicketsByItem = new Map<string, typeof qcTickets>()
    for (const ticket of qcTickets) {
      if (ticket.cutItemId) {
        const itemTickets = qcTicketsByItem.get(ticket.cutItemId) ?? []
        itemTickets.push(ticket)
        qcTicketsByItem.set(ticket.cutItemId, itemTickets)
        continue
      }

      if (!isRecord(ticket.checkItems) || !Array.isArray(ticket.checkItems.bulkPassedItemIds)) continue
      for (const itemId of ticket.checkItems.bulkPassedItemIds) {
        if (typeof itemId !== 'string') continue
        const itemTickets = qcTicketsByItem.get(itemId) ?? []
        itemTickets.push(ticket)
        qcTicketsByItem.set(itemId, itemTickets)
      }
    }

    return {
      project: { id: project.id, code: project.code, status: project.status },
      summary: {
        totalLines: items.length,
        cutLines: items.filter((i) => i.isCut).length,
        readyForQcLines: items.filter((i) => i.isCut && i.qcStatus === QcItemStatus.PENDING).length,
        qcPassedLines: qcPassed,
        qcRejectedLines: items.filter((i) => i.qcStatus === QcItemStatus.REJECTED).length,
        allCutQcPassed: items.length > 0 && qcPassed === items.length,
      },
      items: items.map((item) => ({
        ...item,
        cutLengthMm: Number(item.cutLengthMm),
        qcTickets: qcTicketsByItem.get(item.id) ?? [],
      })),
    }
  }

  /** Dự án phải PRODUCTION_CONFIRMED và thợ cắt phải là người được giao */
  private async loadCuttableProject(tx: Db, projectId: string, userId: string) {
    const project = await tx.project.findUnique({
      where: { id: projectId },
      select: { id: true, code: true, status: true, assignedFabricatorId: true },
    })
    if (!project) throw new NotFoundException('Không tìm thấy dự án')
    if (project.assignedFabricatorId !== userId) {
      throw new ForbiddenException('Bạn không được phân công cắt nhôm cho dự án này')
    }
    if (project.status !== ProjectStatus.PRODUCTION_CONFIRMED) {
      throw new BadRequestException('Chỉ cập nhật trạng thái cắt khi dự án ở PRODUCTION_CONFIRMED.')
    }
    const task = await tx.task.findFirst({
      where: {
        projectId,
        assignedToId: userId,
        taskType: TaskType.CUT_ALUMINUM,
        status: TaskStatus.IN_PROGRESS,
      },
      select: { id: true },
    })
    if (!task) throw new BadRequestException('Bạn cần bắt đầu task cắt nhôm trước khi cập nhật tiến độ cắt.')
    return project
  }

  /** Dự án phải PRODUCTION_CONFIRMED để QC từng thanh */
  private async loadQcCuttableProject(tx: Db, projectId: string) {
    const project = await tx.project.findUnique({
      where: { id: projectId },
      select: { id: true, code: true, status: true, assignedFabricatorId: true },
    })
    if (!project) throw new NotFoundException('Không tìm thấy dự án')
    if (project.status !== ProjectStatus.PRODUCTION_CONFIRMED) {
      throw new BadRequestException('Chỉ QC thanh cắt khi dự án ở PRODUCTION_CONFIRMED')
    }
    return project
  }

  /** Số dòng thanh chưa cắt hoặc chưa được QC duyệt đạt */
  private countNotQcPassed(tx: Db, projectId: string) {
    return tx.doorCutItem.count({
      where: { projectId, OR: [{ isCut: false }, { qcStatus: { not: QcItemStatus.PASSED } }] },
    })
  }

  /** Thợ cắt đánh dấu hoàn tất một dòng DoorCutItem (toàn bộ quantity của mã thanh đó). */
  async markCutItemComplete(projectId: string, itemId: string, userId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const project = await this.loadCuttableProject(tx, projectId, userId)

      const item = await tx.doorCutItem.findFirst({
        where: { id: itemId, projectId },
        select: { id: true, pieceLabel: true, profileCode: true, isCut: true },
      })
      if (!item) throw new NotFoundException('Không tìm thấy thanh nhôm trong dự án')

      if (!item.isCut) {
        const updated = await tx.doorCutItem.updateMany({
          where: { id: itemId, projectId, isCut: false },
          data: {
            isCut: true,
            cutAt: new Date(),
            cutById: userId,
            // Thanh từng bị QC trả về: cắt lại xong thì về PENDING để QC kiểm lại
            qcStatus: QcItemStatus.PENDING,
            qcFailReason: null,
          },
        })
        if (updated.count > 0) {
          await tx.auditLog.create({
            data: {
              userId,
              action: 'MARK_ALUMINUM_CUT',
              targetEntity: 'DoorCutItem',
              targetId: itemId,
              metaData: {
                projectId,
                projectCode: project.code,
                pieceLabel: item.pieceLabel,
                profileCode: item.profileCode,
              },
            },
          })
        }
      }

      const current = await tx.doorCutItem.findUnique({
        where: { id: itemId },
        select: {
          id: true,
          projectId: true,
          pieceLabel: true,
          profileCode: true,
          quantity: true,
          isCut: true,
          cutAt: true,
          qcStatus: true,
          reworkCount: true,
        },
      })
      const remainingUncut =
        typeof tx.doorCutItem.count === 'function'
          ? await tx.doorCutItem.count({ where: { projectId, isCut: false } })
          : null
      return {
        message: 'Đã cập nhật trạng thái cắt',
        item: current,
        remainingUncut,
        projectCode: project.code,
      }
    })

    if (result.remainingUncut === 0) {
      void this.notificationsService?.notifyCuttingCompleted(result.projectCode, projectId).catch(() => undefined)
    }

    return { message: result.message, item: result.item }
  }

  /** Thợ cắt đánh dấu nhiều dòng thanh đã cắt xong trong 1 lần gọi */
  async bulkMarkCutItems(projectId: string, dto: BulkItemIdsDto, userId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const project = await this.loadCuttableProject(tx, projectId, userId)

      const items = await tx.doorCutItem.findMany({
        where: { id: { in: dto.itemIds }, projectId },
        select: { id: true, isCut: true },
      })
      if (items.length !== dto.itemIds.length) {
        const found = new Set(items.map((i) => i.id))
        const missing = dto.itemIds.filter((id) => !found.has(id))
        throw new BadRequestException(
          `Các itemId sau không thuộc dự án: ${missing.slice(0, MAX_LABELS_IN_MESSAGE).join(', ')}`,
        )
      }

      const todoIds = items.filter((i) => !i.isCut).map((i) => i.id)
      if (todoIds.length > 0) {
        await tx.doorCutItem.updateMany({
          where: { id: { in: todoIds }, projectId, isCut: false },
          data: {
            isCut: true,
            cutAt: new Date(),
            cutById: userId,
            qcStatus: QcItemStatus.PENDING,
            qcFailReason: null,
          },
        })
        await tx.auditLog.create({
          data: {
            userId,
            action: 'BULK_MARK_ALUMINUM_CUT',
            targetEntity: 'Project',
            targetId: projectId,
            metaData: { projectCode: project.code, itemIds: todoIds },
          },
        })
      }

      const remainingUncut = await tx.doorCutItem.count({ where: { projectId, isCut: false } })
      return {
        message: 'Đã cập nhật trạng thái cắt',
        updatedLines: todoIds.length,
        alreadyCutLines: items.length - todoIds.length,
        remainingUncutLines: remainingUncut,
        projectCode: project.code,
      }
    })

    if (result.remainingUncutLines === 0 && result.updatedLines > 0) {
      void this.notificationsService?.notifyCuttingCompleted(result.projectCode, projectId).catch(() => undefined)
    }

    return {
      message: result.message,
      updatedLines: result.updatedLines,
      alreadyCutLines: result.alreadyCutLines,
      remainingUncutLines: result.remainingUncutLines,
    }
  }

  // ===========================================================================
  // 6. QC TỪNG THANH SAU KHI CẮT (PRODUCTION_CONFIRMED)
  // ===========================================================================

  /**
   * QC duyệt 1 thanh đã cắt.
   *   - Đạt: qcStatus = PASSED.
   *   - Lỗi: qcStatus = REJECTED, isCut = false (trả thợ cắt cắt lại), reworkCount + 1; bắt buộc failReason + ảnh.
   * Mỗi lần ghi 1 QcTicket (cutItemId). Khi mọi thanh PASSED, QC gọi POST /projects/:id/qc/cutting để sang MANUFACTURING.
   */
  async qcCutItem(projectId: string, itemId: string, dto: QcCutItemDto, inspectorId: string) {
    await this.evidenceStorage.assertEvidenceKeys(projectId, QcEvidenceCategory.CUTTING, dto.evidenceKeys ?? [])

    const result = await this.prisma.$transaction(async (tx) => {
      const project = await this.loadQcCuttableProject(tx, projectId)

      const item = await tx.doorCutItem.findFirst({ where: { id: itemId, projectId } })
      if (!item) throw new NotFoundException('Không tìm thấy thanh nhôm trong dự án')
      if (!item.isCut) {
        throw new BadRequestException(`Thanh ${item.pieceLabel} chưa được thợ cắt đánh dấu đã cắt`)
      }

      const common = { qcCheckedAt: new Date(), qcCheckedById: inspectorId }
      const updated = await tx.doorCutItem.updateMany({
        where: { id: itemId, projectId, isCut: true },
        data: dto.isPassed
          ? { ...common, qcStatus: QcItemStatus.PASSED, qcFailReason: null }
          : {
              ...common,
              qcStatus: QcItemStatus.REJECTED,
              qcFailReason: dto.failReason,
              isCut: false,
              cutAt: null,
              cutById: null,
              reworkCount: { increment: 1 },
            },
      })
      if (updated.count !== 1) throw new ConflictException('Thanh vừa thay đổi, hãy tải lại và thử lại')

      const ticket = await tx.qcTicket.create({
        data: {
          projectId,
          doorId: item.doorId,
          cutItemId: item.id,
          inspectorId,
          stage: QcStage.CUTTING_INSPECTION,
          isPassed: dto.isPassed,
          failReason: dto.failReason,
          checkItems: {
            pieceLabel: item.pieceLabel,
            profileCode: item.profileCode,
            cutLengthMm: Number(item.cutLengthMm),
            quantity: item.quantity,
          },
          evidenceImages: dto.evidenceKeys ?? [],
        },
      })

      await tx.auditLog.create({
        data: {
          userId: inspectorId,
          action: dto.isPassed ? 'QC_CUT_ITEM_PASSED' : 'QC_CUT_ITEM_REJECTED',
          targetEntity: 'DoorCutItem',
          targetId: itemId,
          metaData: { projectId, pieceLabel: item.pieceLabel, qcTicketId: ticket.id },
        },
      })

      const remaining = await this.countNotQcPassed(tx, projectId)
      return {
        message: dto.isPassed
          ? `Thanh ${item.pieceLabel} đạt`
          : `Thanh ${item.pieceLabel} không đạt, đã trả thợ cắt cắt lại`,
        itemId,
        qcStatus: dto.isPassed ? QcItemStatus.PASSED : QcItemStatus.REJECTED,
        qcTicketId: ticket.id,
        remainingNotPassedLines: remaining,
        allCutQcPassed: remaining === 0,
        projectCode: project.code,
        assignedFabricatorId: project.assignedFabricatorId,
        pieceLabel: item.pieceLabel,
      }
    })

    if (!dto.isPassed) {
      void this.notificationsService
        ?.notifyCutItemRejected({
          fabricatorId: result.assignedFabricatorId,
          projectCode: result.projectCode,
          pieceLabel: result.pieceLabel,
          failReason: dto.failReason || 'Sai quy cách',
          itemId,
          projectId,
        })
        .catch(() => undefined)
    }

    return {
      message: result.message,
      itemId: result.itemId,
      qcStatus: result.qcStatus,
      qcTicketId: result.qcTicketId,
      remainingNotPassedLines: result.remainingNotPassedLines,
      allCutQcPassed: result.allCutQcPassed,
    }
  }

  /** QC duyệt ĐẠT nhiều thanh cùng lúc (mọi thanh phải đã được thợ cắt đánh dấu cắt xong). Ghi 1 QcTicket tổng. */
  async bulkQcPassCutItems(projectId: string, dto: BulkItemIdsDto, inspectorId: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.loadQcCuttableProject(tx, projectId)

      const items = await tx.doorCutItem.findMany({
        where: { id: { in: dto.itemIds }, projectId },
        select: { id: true, pieceLabel: true, isCut: true },
      })
      if (items.length !== dto.itemIds.length) {
        const found = new Set(items.map((i) => i.id))
        const missing = dto.itemIds.filter((id) => !found.has(id))
        throw new BadRequestException(
          `Các itemId sau không thuộc dự án: ${missing.slice(0, MAX_LABELS_IN_MESSAGE).join(', ')}`,
        )
      }
      const notCut = items.filter((i) => !i.isCut)
      if (notCut.length > 0) {
        throw new BadRequestException(
          `Các thanh sau chưa được thợ cắt đánh dấu đã cắt: ${notCut
            .slice(0, MAX_LABELS_IN_MESSAGE)
            .map((i) => i.pieceLabel)
            .join(', ')}${notCut.length > MAX_LABELS_IN_MESSAGE ? '...' : ''}`,
        )
      }

      const result = await tx.doorCutItem.updateMany({
        where: { id: { in: dto.itemIds }, projectId, isCut: true },
        data: {
          qcStatus: QcItemStatus.PASSED,
          qcFailReason: null,
          qcCheckedAt: new Date(),
          qcCheckedById: inspectorId,
        },
      })
      if (result.count !== dto.itemIds.length) {
        throw new ConflictException('Trạng thái thanh vừa thay đổi, hãy tải lại và thử lại')
      }

      const ticket = await tx.qcTicket.create({
        data: {
          projectId,
          inspectorId,
          stage: QcStage.CUTTING_INSPECTION,
          isPassed: true,
          checkItems: { bulkPassedItemIds: dto.itemIds, count: dto.itemIds.length },
          evidenceImages: [],
        },
      })
      await tx.auditLog.create({
        data: {
          userId: inspectorId,
          action: 'QC_CUT_ITEMS_BULK_PASSED',
          targetEntity: 'Project',
          targetId: projectId,
          metaData: { count: dto.itemIds.length, qcTicketId: ticket.id },
        },
      })

      const remaining = await this.countNotQcPassed(tx, projectId)
      return {
        message: `Đã duyệt đạt ${dto.itemIds.length} dòng thanh`,
        passedLines: dto.itemIds.length,
        qcTicketId: ticket.id,
        remainingNotPassedLines: remaining,
        allCutQcPassed: remaining === 0,
      }
    })
  }

  // ===========================================================================
  // 7. THỢ LẮP: LẤY THANH THEO TỪNG BỘ CỬA, ĐÁNH DẤU RÁP XONG (MANUFACTURING)
  // ===========================================================================

  /**
   * Thợ lắp / QC / chủ xưởng xem các thanh đã cắt, GOM THEO TỪNG BỘ CỬA, kèm mã thanh để ráp đúng.
   * Thợ lắp (ON_SITE_INSTALLER) chỉ thấy các bộ cửa được giao cho mình (task FRAME_ASSEMBLY).
   */
  async getCutItemsForAssembly(projectId: string, userId: string, role: UserRole) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, code: true, name: true, status: true },
    })
    if (!project) throw new NotFoundException('Không tìm thấy dự án')

    const assemblyStatuses: ProjectStatus[] = [
      ProjectStatus.MANUFACTURING,
      ProjectStatus.READY_TO_SHIP,
      ProjectStatus.INSTALLING,
    ]
    if (!assemblyStatuses.includes(project.status)) {
      throw new BadRequestException(
        'Chỉ xem thanh nhôm để lắp khi dự án ở MANUFACTURING, READY_TO_SHIP hoặc INSTALLING.',
      )
    }

    const isInstaller = role === UserRole.ON_SITE_INSTALLER
    const myFrameTask = {
      assignedToId: userId,
      taskType: TaskType.FRAME_ASSEMBLY,
    }

    if (isInstaller) {
      const mine = await this.prisma.task.count({ where: { projectId, ...myFrameTask } })
      if (mine === 0) throw new ForbiddenException('Bạn chưa được giao bộ cửa nào để lắp khung ở dự án này')
    }

    const doors = await this.prisma.door.findMany({
      where: { projectId, ...(isInstaller && { tasks: { some: myFrameTask } }) },
      orderBy: { code: 'asc' },
      select: {
        id: true,
        code: true,
        doorType: true,
        openingDirection: true,
        rawWidth: true,
        rawHeight: true,
        quantity: true,
        frameQcStatus: true,
        frameQcFailReason: true,
        tasks: {
          where: { taskType: TaskType.FRAME_ASSEMBLY },
          orderBy: { assignedAt: 'desc' },
          take: 1,
          select: {
            id: true,
            status: true,
            dueAt: true,
            startedAt: true,
            completedAt: true,
            reworkReason: true,
            assignedTo: { select: { id: true, fullName: true } },
          },
        },
      },
    })

    const cutItems = await this.prisma.doorCutItem.findMany({
      where: { projectId, isCut: true, doorId: { in: doors.map((d) => d.id) } },
      orderBy: [{ autoDoorLabel: 'asc' }, { componentPosition: 'asc' }, { pieceLabel: 'asc' }],
      select: {
        id: true,
        doorId: true,
        autoDoorLabel: true,
        pieceLabel: true,
        componentPosition: true,
        partName: true,
        profileCode: true,
        profileName: true,
        cutLengthMm: true,
        cutAngleLeft: true,
        cutAngleRight: true,
        quantity: true,
        isCut: true,
        isAssembled: true,
      },
    })

    const itemsByDoor = new Map<string, typeof cutItems>()
    for (const item of cutItems) {
      const list = itemsByDoor.get(item.doorId)
      if (list) list.push(item)
      else itemsByDoor.set(item.doorId, [item])
    }

    const now = new Date()
    const doorGroups = doors.map((door) => {
      const items = itemsByDoor.get(door.id) ?? []
      const assembledLines = items.filter((i) => i.isAssembled).length
      const task = door.tasks[0] ?? null
      return {
        doorId: door.id,
        doorCode: door.code,
        doorType: door.doorType,
        openingDirection: door.openingDirection,
        rawWidthMm: Number(door.rawWidth),
        rawHeightMm: Number(door.rawHeight),
        frameQcStatus: door.frameQcStatus,
        frameQcFailReason: door.frameQcFailReason,
        assignment: task
          ? {
              ...task,
              isOverdue:
                task.dueAt !== null && task.dueAt < now && task.completedAt === null && task.status !== TaskStatus.DONE,
            }
          : null,
        totalLines: items.length,
        assembledLines,
        isAssembled: items.length > 0 && assembledLines === items.length,
        items: items.map((item) => ({ ...item, cutLengthMm: Number(item.cutLengthMm) })),
      }
    })

    return {
      project: { id: project.id, code: project.code, name: project.name, status: project.status },
      totalDoors: doorGroups.length,
      assembledDoors: doorGroups.filter((d) => d.isAssembled).length,
      totalItems: cutItems.length,
      doors: doorGroups,
    }
  }

  /**
   * Thợ lắp đánh dấu ráp xong MỘT bộ cửa (mọi dòng thanh của bộ đó isAssembled = true).
   * Chỉ đúng thợ được giao bộ cửa này (Task FRAME_ASSEMBLY) và đã bấm bắt đầu mới báo xong được.
   * Bộ từng bị QC khung trả về (REJECTED): ráp lại xong thì frameQcStatus về PENDING để QC kiểm lại.
   */
  async markDoorAssembled(projectId: string, doorId: string, userId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({
        where: { id: projectId },
        select: { id: true, code: true, status: true },
      })
      if (!project) throw new NotFoundException('Không tìm thấy dự án')
      if (project.status !== ProjectStatus.MANUFACTURING) {
        throw new BadRequestException('Chỉ đánh dấu ráp khung khi dự án ở MANUFACTURING.')
      }

      const door = await tx.door.findFirst({
        where: { id: doorId, projectId },
        select: { id: true, code: true, frameQcStatus: true },
      })
      if (!door) throw new NotFoundException('Không tìm thấy bộ cửa trong dự án')
      if (door.frameQcStatus === QcItemStatus.PASSED) {
        throw new BadRequestException(`Bộ cửa ${door.code} đã được QC khung đạt, không cần ráp lại.`)
      }

      // Phân công theo bộ cửa: đúng thợ được giao và đã bấm bắt đầu
      const frameTask = await tx.task.findFirst({
        where: {
          projectId,
          doorId,
          assignedToId: userId,
          taskType: TaskType.FRAME_ASSEMBLY,
          status: TaskStatus.IN_PROGRESS,
        },
      })
      if (!frameTask) {
        throw new ForbiddenException(`Bộ cửa ${door.code} chưa được giao cho bạn hoặc bạn chưa bấm bắt đầu.`)
      }

      const notReady = await tx.doorCutItem.count({
        where: { projectId, doorId, OR: [{ isCut: false }, { qcStatus: { not: QcItemStatus.PASSED } }] },
      })
      if (notReady > 0) {
        throw new BadRequestException(`Bộ cửa ${door.code} còn ${notReady} dòng thanh chưa cắt hoặc chưa QC đạt.`)
      }

      const doneAt = new Date()
      const updated = await tx.doorCutItem.updateMany({
        where: { projectId, doorId },
        data: { isAssembled: true, assembledAt: doneAt, assembledById: userId },
      })
      if (updated.count === 0) throw new BadRequestException(`Bộ cửa ${door.code} chưa có thanh nhôm nào để ráp.`)

      if (door.frameQcStatus === QcItemStatus.REJECTED) {
        await tx.door.update({
          where: { id: doorId },
          data: { frameQcStatus: QcItemStatus.PENDING, frameQcFailReason: null },
        })
      }

      const closed = await tx.task.updateMany({
        where: { id: frameTask.id, status: TaskStatus.IN_PROGRESS },
        data: {
          status: TaskStatus.DONE,
          completedAt: doneAt,
          completedQuota: 1,
          durationSeconds: frameTask.startedAt
            ? Math.max(0, Math.floor((doneAt.getTime() - frameTask.startedAt.getTime()) / 1000))
            : frameTask.durationSeconds,
        },
      })
      if (closed.count !== 1) throw new ConflictException('Task vừa thay đổi, hãy tải lại và thử lại.')

      await tx.auditLog.create({
        data: {
          userId,
          action: 'MARK_DOOR_ASSEMBLED',
          targetEntity: 'Door',
          targetId: doorId,
          metaData: {
            projectId,
            projectCode: project.code,
            doorCode: door.code,
            lines: updated.count,
            isLate: !!frameTask.dueAt && doneAt > frameTask.dueAt,
          },
        },
      })

      return {
        message: `Đã đánh dấu ráp xong bộ cửa ${door.code}, chờ QC khung`,
        doorId,
        doorCode: door.code,
        assembledLines: updated.count,
        frameQcStatus: QcItemStatus.PENDING,
        projectCode: project.code,
      }
    })

    void this.notificationsService
      ?.notifyDoorFrameAssembled({
        projectCode: result.projectCode,
        doorCode: result.doorCode,
        doorId: result.doorId,
        projectId,
      })
      .catch(() => undefined)

    return {
      message: result.message,
      doorId: result.doorId,
      doorCode: result.doorCode,
      assembledLines: result.assembledLines,
      frameQcStatus: result.frameQcStatus,
    }
  }
}
