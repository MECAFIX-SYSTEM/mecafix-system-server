/**
 * cutlist.service.ts - NGHIỆP VỤ TỐI ƯU CẮT NHÔM + CẮT / QC / RÁP TỪNG THANH
 *
 * LUỒNG:
 *   0. Số đo từng bộ cửa được BÓC TÁCH thành các thanh nhôm cần cắt bởi `buildCutItems`.
 *   0b. Dự án QUOTED: thợ cắt kiểm tra TỪNG CÂY nhôm của từng loại, nhập phần méo riêng từng cây (`adjustTrim`).
 *   0c. Dự án QUOTED: chủ xưởng chỉnh lưỡi cưa / số dư / chiến lược (`updateCutSettings`, `resetCutSettings`).
 *   1. Chủ xưởng chốt: QUOTED -> PRODUCTION_CONFIRMED (`confirmProduction`). Ghi DoorCutItem + CutListPlan.
 *      Điều kiện: thợ cắt đã kiểm tra MỌI CÂY của MỌI loại VÀ QC đã duyệt ĐẠT MỌI CÂY.
 *   2. PRODUCTION_CONFIRMED - THỢ CẮT: `listCutItems` lấy từng thanh (itemId) -> `markCutItemComplete` / `bulkMarkCutItems`.
 *   3. PRODUCTION_CONFIRMED - QC: `qcCutItem` / `bulkQcPassCutItems`.
 *        Đạt: qcStatus = PASSED. Lỗi: qcStatus = REJECTED, isCut = false, reworkCount + 1 (trả thợ cắt cắt lại).
 *      Khi mọi thanh PASSED, QC gọi POST /projects/:id/qc/cutting để sang MANUFACTURING (ProjectsService).
 *   4. MANUFACTURING - THỢ LẮP: `getCutItemsForAssembly` (gom theo bộ cửa) -> `markDoorAssembled`.
 *      QC khung từng bộ cửa nằm ở ProjectsService (`submitDoorFrameQc`).
 *
 * KIỂM TRA TỪNG CÂY: dữ liệu từng cây lưu trong ProjectProfileTrim.note (xem bar-inspection.ts), không đổi DB.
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
import {
  BarInspection,
  BarInspectionView,
  aggregateBars,
  encodeBars,
  isBarInspected,
  isLegacyRow,
  readBars,
  summarizeNotes,
  toBarView,
} from './bar-inspection'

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

/** Các cột của ProjectProfileTrim dùng cho kiểm tra / QC từng cây */
const TRIM_SELECT = {
  id: true,
  ruleId: true,
  profileCode: true,
  trimMm: true,
  note: true,
  isInspected: true,
  inspectedAt: true,
  qcStatus: true,
  qcFailReason: true,
  qcCheckedAt: true,
  qcCheckedById: true,
} satisfies Prisma.ProjectProfileTrimSelect

type TrimRow = Prisma.ProjectProfileTrimGetPayload<{ select: typeof TRIM_SELECT }>

/** Số méo dùng để chạy thuật toán cho 1 loại cây */
interface RuleTrims {
  /** Số méo cho cây không có trong barTrims (dòng cũ kiểm tra theo cả loại) */
  defaultTrimMm: number
  /** barTrims[0] = cây số 1... */
  barTrims: number[]
}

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
> & { isTrimInspected: boolean; requiredBars: number; inspectedBars: number; bars: BarInspectionView[] }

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

  // ===========================================================================
  // KIỂM TRA TỪNG CÂY: đọc / ghi ProjectProfileTrim
  // ===========================================================================

  /** Mọi dòng kiểm tra cây của dự án (ruleId -> dòng) */
  private async loadTrimRows(db: Db, projectId: string): Promise<Map<string, TrimRow>> {
    const rows = await db.projectProfileTrim.findMany({ where: { projectId }, select: TRIM_SELECT })
    return new Map<string, TrimRow>(rows.map((r) => [r.ruleId, r]))
  }

  /** Số méo từng cây của 1 loại để chạy thuật toán */
  private ruleTrimsOf(row?: TrimRow): RuleTrims {
    if (!row) return { defaultTrimMm: 0, barTrims: [] }
    if (isLegacyRow(row)) return { defaultTrimMm: Number(row.trimMm) || 0, barTrims: [] }
    return { defaultTrimMm: 0, barTrims: readBars(row, 0, true).map((b) => b.trimMm) }
  }

  /** Số méo lớn nhất của 1 loại cây (để hiển thị trong danh sách) */
  private maxTrimOf(row?: TrimRow): number {
    if (!row) return 0
    if (isLegacyRow(row)) return Number(row.trimMm) || 0
    return Math.max(0, ...readBars(row, 0, true).map((b) => b.trimMm))
  }

  /** Ghi lại các cột tổng hợp của 1 loại cây theo số cây `n` hiện cần (không đổi dữ liệu từng cây) */
  private async syncTrimAggregates(db: Db, projectId: string, ruleId: string, n: number) {
    const row = await db.projectProfileTrim.findUnique({
      where: { projectId_ruleId: { projectId, ruleId } },
      select: TRIM_SELECT,
    })
    if (!row || isLegacyRow(row)) return
    const agg = aggregateBars(readBars(row, n))
    await db.projectProfileTrim.update({
      where: { id: row.id },
      data: {
        trimMm: agg.trimMm,
        isInspected: agg.isInspected,
        inspectedAt: agg.inspectedAt,
        qcStatus: agg.qcStatus,
        qcFailReason: agg.qcFailReason,
        qcCheckedAt: agg.qcCheckedAt,
        qcCheckedById: agg.qcCheckedById,
      },
    })
  }

  /** Ghi dữ liệu từng cây của 1 dòng đã có. Dùng note cũ làm khóa lạc quan: có người ghi chen vào thì báo xung đột */
  private async writeBars(db: Db, row: TrimRow, bars: BarInspection[], n: number) {
    const agg = aggregateBars(bars.slice(0, n))
    const updated = await db.projectProfileTrim.updateMany({
      where: { id: row.id, note: row.note },
      data: {
        note: encodeBars(bars),
        trimMm: agg.trimMm,
        isInspected: agg.isInspected,
        inspectedAt: agg.inspectedAt,
        qcStatus: agg.qcStatus,
        qcFailReason: agg.qcFailReason,
        qcCheckedAt: agg.qcCheckedAt,
        qcCheckedById: agg.qcCheckedById,
      },
    })
    if (updated.count !== 1) {
      throw new ConflictException('Loại cây này vừa được cập nhật, hãy tải lại và thử lại')
    }
  }

  /** Cây cần thao tác: không truyền = mọi cây 1..n. Truyền thì phải nằm trong 1..n */
  private resolveBarTargets(barIndexes: number[] | undefined, n: number, profileCode: string): number[] {
    if (!barIndexes) return Array.from({ length: n }, (_, k) => k + 1)
    const invalid = barIndexes.filter((i) => i < 1 || i > n)
    if (invalid.length > 0) {
      throw new BadRequestException(
        `Loại cây ${profileCode} hiện chỉ cần ${n} cây, không có cây số ${invalid.join(', ')}`,
      )
    }
    return [...new Set(barIndexes)].sort((a, b) => a - b)
  }

  /** Gắn trạng thái kiểm tra từng cây vào từng dòng (dùng cho sơ đồ đã lưu) */
  private async withInspection<T extends { ruleId: string; totalStockBars: number }>(
    db: Db,
    projectId: string,
    rows: T[],
  ) {
    const trimRows = await this.loadTrimRows(db, projectId)
    return rows.map((r) => {
      const bars = readBars(trimRows.get(r.ruleId), r.totalStockBars)
      return {
        ...r,
        isTrimInspected: bars.length > 0 && bars.every(isBarInspected),
        requiredBars: bars.length,
        inspectedBars: bars.filter(isBarInspected).length,
        bars: bars.map(toBarView),
      }
    })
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
    const trimRows = await this.loadTrimRows(db, projectId)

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
          trimMm: this.maxTrimOf(trimRows.get(p.ruleId)),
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
   *   - Số méo lấy THEO TỪNG CÂY từ ProjectProfileTrim (cây chưa kiểm tra tính là 0mm).
   *   - kerf + số dư lấy theo thứ tự: `settingOverrides` (chạy thử) > cài đặt chủ xưởng đã lưu (CutListPlan khi QUOTED)
   *     > mặc định (lưỡi 3mm, số dư theo ProfileProductionRule.pieceAllowanceMm).
   * Trả thêm barStates: trạng thái kiểm tra / QC của từng cây (1..totalStockBars) của mỗi loại cây.
   */
  private async buildPlans(db: Db, projectId: string, settingOverrides?: Map<string, CutSetting>) {
    const items = await buildCutItems(db, projectId)

    const trimRows = await this.loadTrimRows(db, projectId)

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
      const trims = this.ruleTrimsOf(trimRows.get(ruleId))

      const result = optimizeCutting(this.toPieces(list), Number(rule.standardLengthMm), {
        kerfMm,
        trimMm: trims.defaultTrimMm,
        barTrims: trims.barTrims,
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

    // Trạng thái từng cây: loại cây được xem là đã kiểm tra khi MỌI cây 1..totalStockBars đã được thợ cắt kiểm
    const barStates = new Map<string, BarInspection[]>()
    const inspectedRuleIds = new Set<string>()
    for (const plan of plans) {
      const bars = readBars(trimRows.get(plan.ruleId), plan.totalStockBars)
      barStates.set(plan.ruleId, bars)
      if (bars.length > 0 && bars.every(isBarInspected)) inspectedRuleIds.add(plan.ruleId)
    }
    return { plans, items, inspectedRuleIds, barStates }
  }

  /** Ghi DoorCutItem và CutListPlan (ghi đè bản cũ) từ kết quả buildPlans */
  private async savePlans(
    db: Db,
    projectId: string,
    built: { plans: Prisma.CutListPlanCreateManyInput[]; items: Prisma.DoorCutItemCreateManyInput[] },
  ) {
    await db.doorCutItem.deleteMany({ where: { projectId } })
    await db.doorCutItem.createMany({ data: built.items })

    await db.cutListPlan.deleteMany({ where: { projectId } })
    await db.cutListPlan.createMany({ data: built.plans })
  }

  /**
   * Bóc tách + tối ưu + GHI DB (DoorCutItem và CutListPlan, ghi đè bản cũ).
   * buildPlans chạy TRƯỚC khi xóa CutListPlan nên đọc được cài đặt chủ xưởng đã chỉnh (khi QUOTED).
   */
  async optimizeInTx(db: Db, projectId: string) {
    const built = await this.buildPlans(db, projectId)
    await this.savePlans(db, projectId, built)
    return built.plans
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

      // Tính sơ đồ 1 lần (đã trừ méo từng cây), rồi kiểm tra MỌI CÂY của MỌI loại đã kiểm tra + QC đạt.
      // LƯŨ Ý (lỗi 2): số cây (totalStockBars) có thể thay đổi sau khi thợ cắt nhập méo (VD 5 → 6 cây).
      // Cây mới sinh ra sẽ chưa có dữ liệu kiểm tra → readBars trả emptyBar → bị bắt ở notInspected.
      // QC phải duyệt lại cây mới này trước khi chốt sản xuất được.
      const built = await this.buildPlans(tx, projectId)
      const trimRows = await this.loadTrimRows(tx, projectId)
      const sortedPlans = [...built.plans].sort((a, b) => a.profileCode.localeCompare(b.profileCode))

      const notInspected: string[] = []
      const notQcPassed: string[] = []
      for (const plan of sortedPlans) {
        const bars = readBars(trimRows.get(plan.ruleId), plan.totalStockBars)
        const missing = bars.filter((b) => !isBarInspected(b)).map((b) => b.barIndex)
        if (missing.length > 0) {
          notInspected.push(`${plan.profileCode} (cây ${missing.join(', ')})`)
          continue
        }
        // Thợ cắt kiểm lại sau lần QC thì trạng thái QC của cây đó đã về PENDING
        const notPassed = bars.filter((b) => b.qcStatus !== QcItemStatus.PASSED).map((b) => b.barIndex)
        if (notPassed.length > 0) notQcPassed.push(`${plan.profileCode} (cây ${notPassed.join(', ')})`)
      }
      if (notInspected.length > 0) {
        throw new BadRequestException(
          `Thợ cắt chưa kiểm tra xong cây nhôm: còn ${notInspected.length} loại cây chưa kiểm tra đủ (${notInspected
            .slice(0, MAX_LABELS_IN_MESSAGE)
            .join('; ')}${notInspected.length > MAX_LABELS_IN_MESSAGE ? '...' : ''})`,
        )
      }
      if (notQcPassed.length > 0) {
        throw new BadRequestException(
          `QC chưa duyệt đạt việc kiểm tra cây nhôm: còn ${notQcPassed.length} loại cây (${notQcPassed
            .slice(0, MAX_LABELS_IN_MESSAGE)
            .join('; ')}${notQcPassed.length > MAX_LABELS_IN_MESSAGE ? '...' : ''})`,
        )
      }

      await this.savePlans(tx, projectId, built)
      const plans = built.plans

      // Đổi trạng thái có điều kiện: 2 người bấm chốt cùng lúc thì chỉ 1 người thành công
      const transition = await tx.project.updateMany({
        where: { id: projectId, status: ProjectStatus.QUOTED },
        data: { status: ProjectStatus.PRODUCTION_CONFIRMED },
      })
      if (transition.count !== 1) {
        throw new ConflictException('Trạng thái dự án vừa thay đổi, hãy tải lại và thử lại')
      }

      // LUU Y: barIndex trong cuttingPatterns khi cac cay co meo giong nhau (sortByFill=true)
      // la thu tu cat, khong phai cay vat ly. De lay meo dung tung cay vat ly, doc tu barStates.
      const trimmedBars = plans
        .map((p) => ({
          profileCode: p.profileCode,
          bars: (built.barStates.get(p.ruleId) ?? [])
            .filter((b) => b.trimMm > 0)
            .map((b) => ({ barIndex: b.barIndex, trimMm: b.trimMm })),
        }))
        .filter((p) => p.bars.length > 0)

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
            trimmedBars,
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
  private async buildPreview(projectId: string, db: Db = this.prisma, settingOverrides?: Map<string, CutSetting>) {
    const { plans, items, inspectedRuleIds, barStates } = await this.buildPlans(db, projectId, settingOverrides)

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
    const list = (await this.enrich(db, summaries, pieceCounts)).map((r) => {
      const bars = barStates.get(r.ruleId) ?? []
      const plan = plans.find((p) => p.ruleId === r.ruleId)
      const patterns = (plan?.cuttingPatterns ?? []) as unknown as { trimMm: number }[]
      return {
        ...r,
        // Số méo lớn nhất trong các cây thực sự dùng (chi tiết từng cây nằm trong bars / cuttingPatterns)
        trimMm: Math.max(0, ...patterns.map((b) => b.trimMm)),
        isPreview: true,
        isTrimInspected: inspectedRuleIds.has(r.ruleId),
        requiredBars: bars.length,
        inspectedBars: bars.filter(isBarInspected).length,
        bars: bars.map(toBarView),
      }
    })
    return { plans, list, barStates }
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
      requiredBars: meta.requiredBars,
      inspectedBars: meta.inspectedBars,
      bars: meta.bars,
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
  private async enrichOne<T extends { projectId: string; ruleId: string; profileCode: string; totalStockBars: number }>(
    plan: T,
  ) {
    const all = await this.prisma.cutListPlan.findMany({
      where: { projectId: plan.projectId },
      select: SUMMARY_SELECT,
    })
    const sequenced = await this.enrich(this.prisma, all)
    const meta = sequenced.find((s) => s.ruleId === plan.ruleId)
    const trimRows = await this.loadTrimRows(this.prisma, plan.projectId)
    const bars = readBars(trimRows.get(plan.ruleId), plan.totalStockBars)
    return {
      ...plan,
      doorType: meta?.doorType ?? null,
      role: meta?.role ?? null,
      supportedSwing: meta?.supportedSwing ?? null,
      standardLengthMm: meta?.standardLengthMm ?? null,
      totalPieces: meta?.totalPieces ?? 0,
      cutSequence: meta?.cutSequence ?? 0,
      trimMm: meta?.trimMm ?? 0,
      isTrimInspected: bars.length > 0 && bars.every(isBarInspected),
      requiredBars: bars.length,
      inspectedBars: bars.filter(isBarInspected).length,
      bars: bars.map(toBarView),
      isPreview: false,
    }
  }

  // ===========================================================================
  // 2b. TÌNH TRẠNG KIỂM TRA TỪNG CÂY NHÔM CỦA THỢ CẮT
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

    type ProfileTypeRow = { ruleId: string; profileCode: string; profileName: string; totalStockBars: number }
    const profileTypes: ProfileTypeRow[] =
      project.status === ProjectStatus.QUOTED
        ? (await this.buildPreview(projectId)).list.map((r) => ({
            ruleId: r.ruleId,
            profileCode: r.profileCode,
            profileName: r.profileName,
            totalStockBars: r.totalStockBars,
          }))
        : hasOfficialPlan(project.status)
          ? await this.prisma.cutListPlan.findMany({
              where: { projectId },
              select: { ruleId: true, profileCode: true, profileName: true, totalStockBars: true },
              orderBy: { profileCode: 'asc' },
            })
          : []

    const trimRows = await this.loadTrimRows(this.prisma, projectId)

    const profiles = profileTypes.map((p) => {
      const bars = readBars(trimRows.get(p.ruleId), p.totalStockBars)
      const agg = aggregateBars(bars)
      return {
        ruleId: p.ruleId,
        profileCode: p.profileCode,
        profileName: p.profileName,
        isInspected: agg.isInspected,
        requiredBars: bars.length,
        inspectedBars: bars.filter(isBarInspected).length,
        trimMm: agg.trimMm,
        note: summarizeNotes(bars),
        inspectedAt: agg.inspectedAt,
        pendingBarIndexes: bars.filter((b) => !isBarInspected(b)).map((b) => b.barIndex),
        bars: bars.map(toBarView),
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
      totalBars: profiles.reduce((sum, p) => sum + p.requiredBars, 0),
      inspectedBars: profiles.reduce((sum, p) => sum + p.inspectedBars, 0),
      completed: profiles.length > 0 && inspectedCount === profiles.length,
      lastInspectedAt,
      pendingProfiles: profiles.filter((p) => !p.isInspected),
      profiles,
    }
  }

  // ===========================================================================
  // 3. THỢ CẮT KIỂM TRA TỪNG CÂY, NHẬP PHẦN MÉO RIÊNG TỪNG CÂY, CHẠY LẠI RIÊNG 1 LOẠI CÂY
  // ===========================================================================

  /** Quyền + trạng thái chung cho các API thợ cắt nhập phần hỏng/méo (1 loại cây hoặc nhiều loại cây) */
  private async assertCanInspectAluminum(projectId: string, userId: string) {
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
  }

  async adjustTrim(projectId: string, ruleId: string, dto: AdjustTrimDto, userId: string) {
    await this.assertCanInspectAluminum(projectId, userId)
    return this.adjustTrimBeforeConfirm(projectId, ruleId, dto, userId)
  }

  /**
   * Thợ cắt kiểm tra NHIỀU loại cây trong 1 lần gọi.
   * Mỗi phần tử hỗ trợ 2 cách (giống PATCH :ruleId/trim nhưng có thêm ruleId):
   *   - bars[]: kiểm tra TỪNG CÂY riêng (barIndex + trimMm). Không gửi cùng trimMm.
   *   - trimMm: áp dụng cùng 1 số méo cho MỌI cây hiện có của loại (tương thích cũ).
   * Tất cả hoặc không có gì: lỗi ở loại cây nào thì cả transaction bị hủy.
   * Loại cây được kiểm tra lại thì kết quả QC cũ mất hiệu lực (qcStatus về PENDING).
   */
  async bulkAdjustTrim(projectId: string, dto: BulkAdjustTrimDto, userId: string) {
    await this.assertCanInspectAluminum(projectId, userId)

    const ruleIds = dto.items.map((item) => item.ruleId)
    if (new Set(ruleIds).size !== ruleIds.length) {
      throw new BadRequestException('ruleId bị trùng trong danh sách items')
    }

    // Kiểm tra sớm: mỗi item phải có bars[] hoặc trimMm, không được có cả hai
    for (const item of dto.items) {
      if (item.bars !== undefined && item.trimMm !== undefined) {
        throw new BadRequestException(
          `Loại cây ${item.ruleId}: chỉ gửi bars (từng cây) hoặc trimMm (cả loại), không gửi cả hai`,
        )
      }
      if (item.bars === undefined && item.trimMm === undefined) {
        throw new BadRequestException(
          `Loại cây ${item.ruleId}: phải truyền bars (kiểm tra từng cây) hoặc trimMm (áp dụng cho mọi cây)`,
        )
      }
      if (item.bars !== undefined) {
        const indexes = item.bars.map((b) => b.barIndex)
        if (new Set(indexes).size !== indexes.length) {
          throw new BadRequestException(`Loại cây ${item.ruleId}: barIndex bị trùng trong danh sách bars`)
        }
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const current = await tx.project.findUnique({ where: { id: projectId }, select: { status: true } })
      if (current?.status !== ProjectStatus.QUOTED) {
        throw new ConflictException('Trạng thái dự án vừa thay đổi, hãy tải lại và thử lại')
      }

      // Số cây hiện cần của từng loại (tính trước khi đổi số méo)
      const before = await this.buildPlans(tx, projectId)
      const planByRule = new Map<string, Prisma.CutListPlanCreateManyInput>(before.plans.map((p) => [p.ruleId, p]))
      const unknownRules = ruleIds.filter((id) => !planByRule.has(id))
      if (unknownRules.length > 0) {
        throw new NotFoundException(
          `Các loại cây (ruleId) không nằm trong danh sách cây cần cắt của dự án: ${unknownRules
            .slice(0, MAX_LABELS_IN_MESSAGE)
            .join(', ')}`,
        )
      }

      const trimRows = await this.loadTrimRows(tx, projectId)
      const now = new Date()
      const audit: Prisma.InputJsonObject[] = []

      for (const item of dto.items) {
        const plan = planByRule.get(item.ruleId)
        if (!plan) throw new NotFoundException('Loại cây này không nằm trong danh sách cây cần cắt của dự án')

        const n = plan.totalStockBars
        const bars = readBars(trimRows.get(item.ruleId), n, true).map((b) => ({ ...b }))
        const trimBefore = Math.max(0, ...bars.map((b) => b.trimMm))

        if (item.bars !== undefined) {
          // Kiểu mới: kiểm tra từng cây riêng (giống adjustTrimBeforeConfirm với dto.bars)
          const tooHigh = item.bars.filter((e) => e.barIndex > n).map((e) => e.barIndex)
          if (tooHigh.length > 0) {
            throw new BadRequestException(
              `Loại cây ${plan.profileCode} hiện cần ${n} cây, không có cây số ${tooHigh.join(', ')}`,
            )
          }
          for (const e of item.bars) {
            bars[e.barIndex - 1] = {
              ...bars[e.barIndex - 1],
              trimMm: e.trimMm,
              note: e.note ?? null,
              inspectedAt: now.toISOString(),
              qcStatus: QcItemStatus.PENDING,
              qcFailReason: null,
            }
          }
        } else {
          // Kiểu cũ: áp dụng trimMm chung cho mọi cây 1..n
          // Cây kiểm lại thì kết quả QC cũ của cây đó mất hiệu lực (về PENDING, qcCheckedAt giữ nguyên để nhận ra needsReQc)
          const trimMm = item.trimMm
          for (let i = 0; i < n; i++) {
            bars[i] = {
              ...bars[i],
              trimMm,
              note: item.note ?? null,
              inspectedAt: now.toISOString(),
              qcStatus: QcItemStatus.PENDING,
              qcFailReason: null,
            }
          }
        }

        const agg = aggregateBars(bars)
        const common = {
          profileCode: plan.profileCode,
          trimMm: agg.trimMm,
          note: encodeBars(bars),
          inspectorId: userId,
          isInspected: agg.isInspected,
          inspectedAt: agg.inspectedAt,
          qcStatus: agg.qcStatus,
          qcFailReason: agg.qcFailReason,
          qcCheckedAt: agg.qcCheckedAt,
          qcCheckedById: agg.qcCheckedById,
        }
        await tx.projectProfileTrim.upsert({
          where: { projectId_ruleId: { projectId, ruleId: item.ruleId } },
          create: { projectId, ruleId: item.ruleId, ...common },
          update: common,
        })

        audit.push({
          ruleId: item.ruleId,
          profileCode: plan.profileCode,
          bars: n,
          trimMmBefore: trimBefore,
          trimMmAfter: item.trimMm ?? Math.max(0, ...(item.bars ?? []).map((b) => b.trimMm)),
          note: item.note ?? null,
        })
      }

      // Chạy lại thuật toán 1 lần cho cả dự án. Lỗi (VD thanh dài hơn cây khả dụng) thì cả transaction bị hủy
      const { plans, list } = await this.buildPreview(projectId, tx)

      // Số cây có thể đổi sau khi trừ méo (VD 5 -> 6 cây): ghi lại các cột tổng hợp theo số cây mới
      for (const item of dto.items) {
        const plan = plans.find((p) => p.ruleId === item.ruleId)
        if (!plan) throw new NotFoundException('Loại cây này không nằm trong danh sách cây cần cắt của dự án')
        await this.syncTrimAggregates(tx, projectId, item.ruleId, plan.totalStockBars)
      }

      await tx.auditLog.create({
        data: {
          userId,
          action: 'BULK_INSPECT_ALUMINUM_TRIM',
          targetEntity: 'Project',
          targetId: projectId,
          metaData: { count: dto.items.length, profiles: audit },
        },
      })

      const sent = new Set(ruleIds)
      const inspectedProfileTypes = list.filter((l) => l.isTrimInspected).length
      return {
        message: `Đã kiểm tra ${dto.items.length} loại cây`,
        updatedProfiles: dto.items.length,
        summary: {
          totalProfileTypes: list.length,
          inspectedProfileTypes,
          pendingProfileTypes: list.length - inspectedProfileTypes,
          allInspected: list.length > 0 && inspectedProfileTypes === list.length,
        },
        profiles: list.filter((l) => sent.has(l.ruleId)),
      }
    }, LONG_TX_OPTIONS)
  }

  /** Danh sách cây + số méo từ body. Kiểu cũ (chỉ trimMm) áp dụng cho mọi cây hiện có `currentBars` */
  private resolveTrimEntries(dto: AdjustTrimDto, currentBars: number) {
    if (dto.bars !== undefined && dto.trimMm !== undefined) {
      throw new BadRequestException('Chỉ gửi bars (từng cây) hoặc trimMm (cả loại), không gửi cả hai')
    }
    if (dto.bars !== undefined) {
      const indexes = dto.bars.map((b) => b.barIndex)
      if (new Set(indexes).size !== indexes.length) {
        throw new BadRequestException('barIndex bị trùng trong danh sách bars')
      }
      return dto.bars.map((b) => ({ barIndex: b.barIndex, trimMm: b.trimMm, note: b.note ?? null }))
    }
    if (dto.trimMm === undefined) {
      throw new BadRequestException(
        'Phải truyền bars (kiểm tra từng cây) hoặc trimMm (áp dụng cho mọi cây của loại này)',
      )
    }
    const trimMm = dto.trimMm
    return Array.from({ length: currentBars }, (_, k) => ({ barIndex: k + 1, trimMm, note: dto.note ?? null }))
  }

  private async adjustTrimBeforeConfirm(projectId: string, ruleId: string, dto: AdjustTrimDto, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.project.findUnique({ where: { id: projectId }, select: { status: true } })
      if (current?.status !== ProjectStatus.QUOTED) {
        throw new ConflictException('Trạng thái dự án vừa thay đổi, hãy tải lại và thử lại')
      }

      const rule = await tx.profileProductionRule.findUnique({ where: { id: ruleId }, select: { profileCode: true } })
      if (!rule) throw new NotFoundException('Loại cây này không nằm trong danh sách cây cần cắt của dự án')

      const row = (await this.loadTrimRows(tx, projectId)).get(ruleId)

      // Số cây hiện cần chỉ cần biết khi gửi kiểu cũ (trimMm cho cả loại) hoặc khi dòng DB là dữ liệu cũ
      let currentBars = 0
      if (dto.bars === undefined || isLegacyRow(row)) {
        const before = await this.buildPlans(tx, projectId)
        const planBefore = before.plans.find((p) => p.ruleId === ruleId)
        if (!planBefore) {
          throw new NotFoundException('Loại cây này không nằm trong danh sách cây cần cắt của dự án')
        }
        currentBars = planBefore.totalStockBars
      }

      const entries = this.resolveTrimEntries(dto, currentBars)
      const upper = Math.max(currentBars, ...entries.map((e) => e.barIndex))
      const bars = readBars(row, upper, true).map((b) => ({ ...b }))
      const before = bars.map((b) => ({ ...b }))

      // Cây kiểm lại thì kết quả QC cũ của cây đó mất hiệu lực (về PENDING, qcCheckedAt giữ nguyên để nhận ra needsReQc)
      const now = new Date()
      for (const e of entries) {
        bars[e.barIndex - 1] = {
          ...bars[e.barIndex - 1],
          trimMm: e.trimMm,
          note: e.note,
          inspectedAt: now.toISOString(),
          qcStatus: QcItemStatus.PENDING,
          qcFailReason: null,
        }
      }

      const agg = aggregateBars(bars)
      const common = {
        profileCode: rule.profileCode,
        trimMm: agg.trimMm,
        note: encodeBars(bars),
        inspectorId: userId,
        isInspected: agg.isInspected,
        inspectedAt: agg.inspectedAt,
        qcStatus: agg.qcStatus,
        qcFailReason: agg.qcFailReason,
        qcCheckedAt: agg.qcCheckedAt,
        qcCheckedById: agg.qcCheckedById,
      }
      await tx.projectProfileTrim.upsert({
        where: { projectId_ruleId: { projectId, ruleId } },
        create: { projectId, ruleId, ...common },
        update: common,
      })

      // Chạy lại thuật toán với số méo từng cây. Lỗi (VD thanh dài hơn cây khả dụng) thì cả transaction bị hủy, không lưu gì
      const { plans, list } = await this.buildPreview(projectId, tx)
      const plan = plans.find((p) => p.ruleId === ruleId)
      const meta = list.find((l) => l.ruleId === ruleId)
      if (!plan || !meta) {
        throw new NotFoundException('Loại cây này không nằm trong danh sách cây cần cắt của dự án')
      }

      const tooHigh = entries.filter((e) => e.barIndex > plan.totalStockBars).map((e) => e.barIndex)
      if (tooHigh.length > 0) {
        throw new BadRequestException(
          `Loại cây ${plan.profileCode} hiện cần ${plan.totalStockBars} cây, không có cây số ${tooHigh.join(', ')}`,
        )
      }

      // Số cây có thể đổi sau khi trừ méo (VD 5 -> 6 cây): ghi lại các cột tổng hợp theo số cây mới
      await this.syncTrimAggregates(tx, projectId, ruleId, plan.totalStockBars)

      await tx.auditLog.create({
        data: {
          userId,
          action: 'INSPECT_ALUMINUM_TRIM',
          targetEntity: 'Project',
          targetId: projectId,
          metaData: {
            ruleId,
            profileCode: plan.profileCode,
            bars: entries.map((e) => ({
              barIndex: e.barIndex,
              trimMmBefore: before[e.barIndex - 1]?.trimMm ?? 0,
              trimMmAfter: e.trimMm,
              note: e.note,
            })),
            totalStockBarsAfter: plan.totalStockBars,
          },
        },
      })

      return this.toPreviewDetail(plan, meta)
    }, LONG_TX_OPTIONS)
  }

  // ===========================================================================
  // 2c. QC DUYỆT VIỆC THỢ CẮT KIỂM TRA TỪNG CÂY NHÔM (QUOTED, trước khi chốt sản xuất)
  // ===========================================================================

  /** Tình trạng QC kiểm tra cây nhôm theo từng loại cây và từng cây */
  async getQcInspection(projectId: string, userId: string, role: UserRole) {
    const base = await this.getInspection(projectId, userId, role)

    const checkerIds = [
      ...new Set(base.profiles.flatMap((p) => p.bars.map((b) => b.qcCheckedById)).filter((id): id is string => !!id)),
    ]
    const checkers = checkerIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: checkerIds } },
          select: { id: true, fullName: true, phone: true },
        })
      : []
    const checkerMap = new Map(checkers.map((u) => [u.id, u]))

    const profiles = base.profiles.map((p) => {
      const agg = aggregateBars(p.bars)
      const bars = p.bars.map((b) => ({
        ...b,
        qcCheckedBy: b.qcCheckedById ? (checkerMap.get(b.qcCheckedById) ?? null) : null,
        // QC chỉ duyệt được cây thợ cắt đã kiểm
        canQc: base.applicable && b.isInspected,
      }))
      const rejectedBar = bars.find((b) => b.isInspected && b.qcStatus === QcItemStatus.REJECTED)
      return {
        ruleId: p.ruleId,
        profileCode: p.profileCode,
        profileName: p.profileName,
        isInspected: p.isInspected,
        requiredBars: p.requiredBars,
        inspectedBars: p.inspectedBars,
        passedBars: bars.filter((b) => b.isInspected && b.qcStatus === QcItemStatus.PASSED).length,
        rejectedBars: bars.filter((b) => b.isInspected && b.qcStatus === QcItemStatus.REJECTED).length,
        awaitingQcBars: bars.filter((b) => b.isInspected && b.qcStatus === QcItemStatus.PENDING).length,
        trimMm: p.trimMm,
        note: p.note,
        inspectedAt: p.inspectedAt,
        // Trạng thái tổng của cả loại: PASSED khi mọi cây đạt, REJECTED khi có cây bị trả về
        qcStatus: agg.qcStatus,
        qcCheckedAt: agg.qcCheckedAt,
        qcFailReason: rejectedBar?.qcFailReason ?? null,
        qcCheckedBy: agg.qcCheckedById ? (checkerMap.get(agg.qcCheckedById) ?? null) : null,
        // Có cây thợ cắt đã kiểm lại sau lần QC trước nên cần QC lại
        needsReQc: bars.some((b) => b.needsReQc),
        canQc: base.applicable && p.inspectedBars > 0,
        bars,
      }
    })

    const total = profiles.length
    const passed = profiles.filter((p) => p.qcStatus === QcItemStatus.PASSED).length
    const rejected = profiles.filter((p) => p.qcStatus === QcItemStatus.REJECTED).length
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
        totalBars: profiles.reduce((sum, p) => sum + p.requiredBars, 0),
        qcPassedBars: profiles.reduce((sum, p) => sum + p.passedBars, 0),
        qcRejectedBars: profiles.reduce((sum, p) => sum + p.rejectedBars, 0),
        awaitingQcBars: profiles.reduce((sum, p) => sum + p.awaitingQcBars, 0),
      },
      pendingQcProfiles: profiles.filter((p) => p.awaitingQcBars > 0),
      profiles,
    }
  }

  /** QC duyệt (đạt / lỗi) việc thợ cắt kiểm tra TỪNG CÂY của 1 loại cây nhôm */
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

      const { plans } = await this.buildPlans(tx, projectId)
      const plan = plans.find((p) => p.ruleId === ruleId)
      if (!plan) throw new NotFoundException('Loại cây này không nằm trong danh sách cây cần cắt của dự án')
      const n = plan.totalStockBars

      const row = (await this.loadTrimRows(tx, projectId)).get(ruleId)
      const bars = readBars(row, n, true).map((b) => ({ ...b }))
      const targets = this.resolveBarTargets(dto.barIndexes, n, plan.profileCode)

      const notInspected = targets.filter((i) => !isBarInspected(bars[i - 1]))
      if (!row || notInspected.length > 0) {
        throw new BadRequestException(
          `Thợ cắt chưa kiểm tra cây số ${notInspected.join(', ')} của loại ${plan.profileCode}, QC chưa duyệt được`,
        )
      }

      const now = new Date().toISOString()
      for (const i of targets) {
        bars[i - 1] = {
          ...bars[i - 1],
          qcStatus: dto.isPassed ? QcItemStatus.PASSED : QcItemStatus.REJECTED,
          qcFailReason: dto.isPassed ? null : (dto.failReason ?? null),
          qcCheckedAt: now,
          qcCheckedById: inspectorId,
        }
      }
      // Nếu thợ cắt vừa kiểm lại trong lúc QC đang bấm thì báo xung đột
      await this.writeBars(tx, row, bars, n)

      const ticket = await tx.qcTicket.create({
        data: {
          projectId,
          inspectorId,
          stage: QcStage.MATERIAL_INSPECTION,
          isPassed: dto.isPassed,
          failReason: dto.isPassed ? null : dto.failReason,
          checkItems: {
            ruleId,
            profileCode: plan.profileCode,
            barIndexes: targets,
            bars: targets.map((i) => ({
              barIndex: i,
              trimMm: bars[i - 1].trimMm,
              fabricatorNote: bars[i - 1].note,
            })),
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
            profileCode: plan.profileCode,
            barIndexes: targets,
            qcTicketId: ticket.id,
            failReason: dto.failReason ?? null,
          },
        },
      })

      return { profileCode: plan.profileCode, qcTicketId: ticket.id, barIndexes: targets }
    }, LONG_TX_OPTIONS)

    const overview = await this.getQcInspection(projectId, inspectorId, UserRole.QC_INSPECTOR)
    const barsText = `cây số ${result.barIndexes.join(', ')} của loại ${result.profileCode}`
    return {
      message: dto.isPassed ? `QC đạt kiểm tra ${barsText}` : `QC không đạt ${barsText}, đã trả thợ cắt kiểm tra lại`,
      ruleId,
      profileCode: result.profileCode,
      barIndexes: result.barIndexes,
      qcStatus: dto.isPassed ? QcItemStatus.PASSED : QcItemStatus.REJECTED,
      qcTicketId: result.qcTicketId,
      summary: overview.summary,
    }
  }

  /**
   * QC duyệt ĐẠT nhiều loại cây / nhiều cây cùng lúc.
   *   - ruleIds: duyệt mọi cây của các loại đó.
   *   - items: duyệt từng cây (ruleId + barIndexes).
   * Mọi cây được chọn phải đã được thợ cắt kiểm tra, nếu không trả 400 và không đổi gì.
   */
  async bulkQcInspectTrimPass(projectId: string, dto: BulkQcInspectTrimDto, inspectorId: string) {
    // ruleId -> 'ALL' hoặc tập số cây
    const wanted = new Map<string, 'ALL' | Set<number>>()
    for (const ruleId of dto.ruleIds ?? []) wanted.set(ruleId, 'ALL')
    for (const item of dto.items ?? []) {
      const existing = wanted.get(item.ruleId)
      if (existing === 'ALL') continue
      if (!item.barIndexes) {
        wanted.set(item.ruleId, 'ALL')
        continue
      }
      const set = existing ?? new Set<number>()
      for (const i of item.barIndexes) set.add(i)
      wanted.set(item.ruleId, set)
    }
    if (wanted.size === 0) {
      throw new BadRequestException('Phải truyền ruleIds (duyệt mọi cây của loại) hoặc items (duyệt từng cây)')
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({ where: { id: projectId }, select: { status: true } })
      if (!project) throw new NotFoundException('Không tìm thấy dự án')
      if (project.status !== ProjectStatus.QUOTED) {
        throw new BadRequestException('Chỉ QC kiểm tra cây nhôm khi dự án đang ở trạng thái QUOTED')
      }

      const { plans } = await this.buildPlans(tx, projectId)
      const trimRows = await this.loadTrimRows(tx, projectId)

      const planByRule = new Map<string, Prisma.CutListPlanCreateManyInput>(plans.map((p) => [p.ruleId, p]))
      const unknownRules = [...wanted.keys()].filter((ruleId) => !planByRule.has(ruleId))
      if (unknownRules.length > 0) {
        throw new BadRequestException(
          `Các loại cây (ruleId) không nằm trong danh sách cây cần cắt của dự án: ${unknownRules
            .slice(0, MAX_LABELS_IN_MESSAGE)
            .join(', ')}`,
        )
      }

      const updates: {
        row: TrimRow
        bars: BarInspection[]
        n: number
        profileCode: string
        targets: number[]
      }[] = []
      const notInspected: string[] = []
      for (const [ruleId, spec] of wanted) {
        const plan = planByRule.get(ruleId)
        if (!plan) throw new NotFoundException('Loại cây này không nằm trong danh sách cây cần cắt của dự án')
        const n = plan.totalStockBars
        const row = trimRows.get(ruleId)
        const bars = readBars(row, n, true).map((b) => ({ ...b }))
        const targets = this.resolveBarTargets(spec === 'ALL' ? undefined : [...spec], n, plan.profileCode)
        const missing = targets.filter((i) => !isBarInspected(bars[i - 1]))
        if (!row || missing.length > 0) {
          notInspected.push(`${plan.profileCode} (cây ${missing.join(', ')})`)
          continue
        }
        updates.push({ row, bars, n, profileCode: plan.profileCode, targets })
      }
      if (notInspected.length > 0) {
        throw new BadRequestException(
          `Thợ cắt chưa kiểm tra: ${notInspected.slice(0, MAX_LABELS_IN_MESSAGE).join('; ')}`,
        )
      }

      const now = new Date().toISOString()
      for (const u of updates) {
        for (const i of u.targets) {
          u.bars[i - 1] = {
            ...u.bars[i - 1],
            qcStatus: QcItemStatus.PASSED,
            qcFailReason: null,
            qcCheckedAt: now,
            qcCheckedById: inspectorId,
          }
        }
        await this.writeBars(tx, u.row, u.bars, u.n)
      }

      const totalBars = updates.reduce((sum, u) => sum + u.targets.length, 0)
      const ticket = await tx.qcTicket.create({
        data: {
          projectId,
          inspectorId,
          stage: QcStage.MATERIAL_INSPECTION,
          isPassed: true,
          checkItems: {
            bulkPassedRuleIds: updates.map((u) => u.row.ruleId),
            profiles: updates.map((u) => ({
              profileCode: u.profileCode,
              barIndexes: u.targets,
              trims: u.targets.map((i) => u.bars[i - 1].trimMm),
            })),
            count: updates.length,
            barCount: totalBars,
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
          metaData: {
            count: updates.length,
            barCount: totalBars,
            qcTicketId: ticket.id,
            ruleIds: updates.map((u) => u.row.ruleId),
          },
        },
      })
      return { count: updates.length, barCount: totalBars, qcTicketId: ticket.id }
    }, LONG_TX_OPTIONS)

    const overview = await this.getQcInspection(projectId, inspectorId, UserRole.QC_INSPECTOR)
    return {
      message: `Đã duyệt đạt ${result.barCount} cây nhôm của ${result.count} loại cây`,
      passedProfiles: result.count,
      passedBars: result.barCount,
      qcTicketId: result.qcTicketId,
      summary: overview.summary,
    }
  }

  // ===========================================================================
  // 4. CHỦ XƯỞNG CHỈNH LƯỠI CƯA / SỐ DƯ MONG MUỐN, CHẠY LẠI THUẬT TOÁN
  // ===========================================================================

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

      const { plans, list } = await this.buildPreview(projectId, tx, new Map([[ruleId, override]]))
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

      // Đổi lưỡi cưa có thể làm đổi số cây cần kiểm tra: cập nhật lại các cột tổng hợp
      await this.syncTrimAggregates(tx, projectId, ruleId, plan.totalStockBars)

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
      // Reset toàn bộ: MỌI cây của MỌI loại cây về trạng thái chưa kiểm tra (note = null cũng xóa dữ liệu từng cây).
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
