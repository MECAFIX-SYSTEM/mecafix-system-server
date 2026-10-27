/**
 * cutlist.service.ts - NGHIỆP VỤ TỐI ƯU CẮT NHÔM CHO DỰ ÁN
 *
 * LUỒNG:
 *   0. Số đo từng bộ cửa (Door.componentMeasurements) được BÓC TÁCH thành các thanh nhôm cần cắt
 *      bởi `buildCutItems` (cut-item-builder.ts).
 *   0b. Khi dự án còn QUOTED, thợ cắt được giao dự án kiểm tra cây nhôm trong kho. Cây loại nào bị
 *      hỏng đầu thì gọt bỏ rồi nhập số mm đã gọt (`adjustTrim`, theo TỪNG loại cây). Lưu ở ProjectProfileTrim.
 *      Mỗi loại cây thợ cắt đều phải nhập (cây tốt nhập trimMm = 0) để được đánh dấu isInspected = true.
 *   0c. [MỚI] Dự án còn QUOTED, chủ xưởng xem bản xem trước, thấy hao phí lớn thì chỉnh LƯỠI CƯA (kerfMm)
 *      và/hoặc SỐ DƯ MONG MUỐN (pieceAllowanceMm) của TỪNG loại cây (`updateCutSettings`). Hệ thống chạy lại thuật toán.
 *      Không ưng thì `resetCutSettings`: lưỡi cưa về 3mm, số dư về theo danh mục, phần hỏng về 0mm.
 *      Nơi lưu: 1 dòng CutListPlan cho loại cây đó (cột kerfMm, pieceAllowanceMm). Khi dự án còn SURVEYING / QUOTED,
 *      dòng này CHỈ là cài đặt, KHÔNG phải sơ đồ chính thức: mọi API xem đều tính lại bản xem trước.
 *   1b. Chủ xưởng muốn chỉnh lại sau khi chốt (chưa cắt thanh nào): `rebuildPlan()` đưa PRODUCTION_CONFIRMED -> QUOTED.
 *   1. Chủ xưởng chốt đơn: QUOTED -> PRODUCTION_CONFIRMED. `confirmProduction()` bóc tách + ghi DoorCutItem + chạy tối ưu
 *      (áp dụng trim của thợ cắt + kerf / số dư chủ xưởng đã chỉnh) + đổi trạng thái trong 1 transaction.
 *   2. Xem danh sách loại cây (`findByProject`) và chi tiết (`findOne`).
 *   3. Sau khi chốt, trim đã nhập trong ProjectProfileTrim được giữ nguyên; API trim không còn cho sửa.
 *
 * THỨ TỰ HIỂN THỊ: Loại cửa (cửa đi -> cửa sổ -> ô fix) -> Khung bao trước, Cánh sau -> mã cây nhôm.
 * Thuật toán nằm ở cutting-optimizer.ts (hàm thuần). Service này chỉ lo DB.
 */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import {
  CutOptimizationStrategy,
  DoorType,
  Prisma,
  ProfileRole,
  ProjectStatus,
  SupportedSwing,
  UserRole,
} from '@prisma/client'
import { PrismaService } from '../../database/prisma.service'
import { CutPieceInput, DEFAULT_KERF_MM, optimizeCutting } from '../../common/utils/cutting-optimizer'
import { AdjustTrimDto } from './dto/adjust-trim.dto'
import { UpdateCutSettingsDto } from './dto/update-cut-settings.dto'

import { buildCutItems } from './cut-item-builder'

/** Client dùng được cho cả PrismaService thường lẫn transaction (tx) */
type Db = Prisma.TransactionClient

/** Quy hoạch động có thể chạy lâu với dự án lớn, mặc định 5s là không đủ */
const LONG_TX_OPTIONS = { maxWait: 10_000, timeout: 60_000 }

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
  constructor(private readonly prisma: PrismaService) {}

  /** Báo 404 nếu dự án không tồn tại, ngược lại trả trạng thái dự án (chỉ lấy cột status cho nhẹ) */
  private async getProjectStatus(projectId: string): Promise<ProjectStatus> {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { status: true } })
    if (!project) throw new NotFoundException('Không tìm thấy dự án')
    return project.status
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
   * Dùng chung cho chốt đơn (ghi lại) và xem trước khi dự án còn QUOTED (không ghi).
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
      // Chủ xưởng chỉnh riêng cho dự án thì dùng số đó, không thì lấy theo danh mục / mặc định
      const allowanceMm = setting?.pieceAllowanceMm ?? Number(rule.pieceAllowanceMm)
      const kerfMm = setting?.kerfMm ?? DEFAULT_KERF_MM
      const optimizationStrategy = setting?.optimizationStrategy ?? CutOptimizationStrategy.MIN_STOCK_BARS
      // Phần hỏng/méo thợ cắt đã gọt bỏ ở đầu cây của loại này. Chưa nhập = 0 (cây tốt)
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
        pieceAllowanceMm: allowanceMm, // lưu lại để adjustTrim chạy lại đúng số dư đã dùng lúc chốt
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
   * Nhận `db` để chạy chung transaction với bước đổi trạng thái dự án.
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
    return this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({
        where: { id: projectId },
        select: { status: true, assignedFabricatorId: true },
      })
      if (!project) throw new NotFoundException('Không tìm thấy dự án')
      if (project.status !== ProjectStatus.QUOTED) {
        throw new BadRequestException('Chỉ chốt sản xuất được khi dự án đang ở trạng thái QUOTED')
      }
      // Bắt buộc phải giao thợ cắt và thợ cắt kiểm tra xong cây nhôm trước khi chốt
      if (!project.assignedFabricatorId) {
        throw new BadRequestException('Phải giao thợ cắt và thợ cắt kiểm tra cây nhôm trước khi chốt sản xuất')
      }

      const plans = await this.optimizeInTx(tx, projectId)

      // Thợ cắt phải kiểm tra xong cây nhôm trước khi chủ xưởng chốt.
      const inspected = await this.loadInspectedRuleIds(tx, projectId)
      const notInspected = plans.filter((p) => !inspected.has(p.ruleId))
      if (notInspected.length > 0) {
        throw new BadRequestException(
          `Thợ cắt chưa kiểm tra xong cây nhôm: còn ${notInspected.length} loại cây chưa kiểm tra (${notInspected
            .map((p) => p.profileCode)
            .join(', ')})`,
        )
      }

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
            fabricatorInspected: notInspected.length === 0,
            // Các loại cây thợ cắt đã gọt phần hỏng trước khi chốt
            trimmedProfiles: Array.from((await this.loadTrims(tx, projectId)).entries())
              .filter(([, trimMm]) => trimMm > 0)
              .map(([ruleId, trimMm]) => ({
                profileCode: plans.find((p) => p.ruleId === ruleId)?.profileCode ?? ruleId,
                trimMm,
              })),
            // Lưỡi cưa / số dư đã dùng cho từng loại cây lúc chốt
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
  }

  /**
   * Đưa dự án ĐÃ CHỐT (PRODUCTION_CONFIRMED) về QUOTED để chủ xưởng / thợ cắt chỉnh lại rồi chốt lại.
   *   - Chỉ khi chưa có thanh nào được cắt (isCut). MANUFACTURING trở đi không quay lại được.
   *   - Xóa DoorCutItem (bóc tách lại khi chốt lại).
   *   - CutListPlan GIỮ NGUYÊN: khi QUOTED các dòng này là cài đặt (lưỡi cưa / số dư / chiến lược đã dùng lúc chốt),
   *     chủ xưởng sửa tiếp hoặc `resetCutSettings` để về mặc định. ProjectProfileTrim (phần hỏng, đã kiểm tra) cũng giữ.
   * Trả bản xem trước của dự án (cùng cấu trúc `findByProject`).
   */
  async rebuildPlan(projectId: string, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({ where: { id: projectId }, select: { status: true } })
      if (!project) throw new NotFoundException('Không tìm thấy dự án')
      if (project.status !== ProjectStatus.PRODUCTION_CONFIRMED) {
        throw new BadRequestException('Chỉ đưa dự án về QUOTED được khi dự án đang ở PRODUCTION_CONFIRMED')
      }

      const cutCount = await tx.doorCutItem.count({ where: { projectId, isCut: true } })
      if (cutCount > 0) {
        throw new ConflictException('Dự án đã có thanh được cắt, không thể đưa về QUOTED')
      }

      // Đổi trạng thái có điều kiện: QC / người khác vừa đổi trạng thái thì không ghi đè
      const transition = await tx.project.updateMany({
        where: { id: projectId, status: ProjectStatus.PRODUCTION_CONFIRMED },
        data: { status: ProjectStatus.QUOTED },
      })
      if (transition.count !== 1) {
        throw new ConflictException('Trạng thái dự án vừa thay đổi, hãy tải lại và thử lại')
      }
      await tx.doorCutItem.deleteMany({ where: { projectId } })

      await tx.auditLog.create({
        data: {
          userId,
          action: 'REBUILD_TO_QUOTED',
          targetEntity: 'Project',
          targetId: projectId,
          metaData: { from: ProjectStatus.PRODUCTION_CONFIRMED, to: ProjectStatus.QUOTED },
        },
      })

      return (await this.buildPreview(projectId, tx)).list
    }, LONG_TX_OPTIONS)
  }

  // ===========================================================================
  // 2. XEM (THỢ CẮT + CHỦ XƯỞNG)
  // ===========================================================================

  /**
   * XEM TRƯỚC khi dự án còn QUOTED: bóc tách từ số đo các bộ cửa và chạy thuật toán (đã áp dụng trim thợ cắt
   * nhập và kerf / số dư chủ xưởng chỉnh), KHÔNG ghi CutListPlan, KHÔNG đổi trạng thái.
   * Kết quả có isPreview = true, id/updatedAt/createdAt = null.
   * Lỗi dữ liệu (thiếu cây nhôm trong danh mục, cửa chưa đo...) được ném ra thành 400 kèm mô tả rõ.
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
   *   - QUOTED: luôn trả bản XEM TRƯỚC tính tại chỗ (isPreview = true), đã áp dụng trim + kerf / số dư đã chỉnh.
   *   - Đã chốt sản xuất: trả sơ đồ đã lưu, isPreview = false.
   *   - SURVEYING: trả mảng rỗng, không phải lỗi.
   */
  async findByProject(projectId: string) {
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

  /** Thợ cắt đánh dấu hoàn tất một dòng DoorCutItem (toàn bộ quantity của mã thanh đó). */
  async markCutItemComplete(projectId: string, itemId: string, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({
        where: { id: projectId },
        select: { id: true, code: true, status: true, assignedFabricatorId: true },
      })
      if (!project) throw new NotFoundException('Không tìm thấy dự án')
      if (project.assignedFabricatorId !== userId) {
        throw new ForbiddenException('Bạn không được phân công cắt nhôm cho dự án này')
      }
      const cuttableStatuses: ProjectStatus[] = [ProjectStatus.PRODUCTION_CONFIRMED, ProjectStatus.MANUFACTURING]
      if (!cuttableStatuses.includes(project.status)) {
        throw new BadRequestException(
          'Chỉ cập nhật trạng thái cắt khi dự án ở PRODUCTION_CONFIRMED hoặc MANUFACTURING.',
        )
      }

      const item = await tx.doorCutItem.findFirst({
        where: { id: itemId, projectId },
        select: { id: true, pieceLabel: true, profileCode: true, isCut: true },
      })
      if (!item) throw new NotFoundException('Không tìm thấy thanh nhôm trong dự án')

      if (!item.isCut) {
        const updated = await tx.doorCutItem.updateMany({
          where: { id: itemId, projectId, isCut: false },
          data: { isCut: true },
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
        select: { id: true, projectId: true, pieceLabel: true, profileCode: true, quantity: true, isCut: true },
      })
      return { message: 'Đã cập nhật trạng thái cắt', item: current }
    })
  }

  /** Thợ lắp xem các dòng nhôm đã cắt, kèm thông tin bộ cửa/vị trí để ráp. */
  async getCutItemsForAssembly(projectId: string, userId: string, role: UserRole) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
        assignedInstallers: { select: { id: true } },
      },
    })
    if (!project) throw new NotFoundException('Không tìm thấy dự án')

    if (
      role === UserRole.ON_SITE_INSTALLER &&
      !project.assignedInstallers.some((installer) => installer.id === userId)
    ) {
      throw new ForbiddenException('Bạn không được phân công lắp đặt dự án này')
    }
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

    const cutItems = await this.prisma.doorCutItem.findMany({
      where: { projectId, isCut: true },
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

    const doors = cutItems.length
      ? await this.prisma.door.findMany({
          where: { id: { in: [...new Set(cutItems.map((item) => item.doorId))] }, projectId },
          select: { id: true, code: true, doorType: true, openingDirection: true, rawWidth: true, rawHeight: true },
        })
      : []
    const doorById = new Map(doors.map((door) => [door.id, door]))

    return {
      project: { id: project.id, code: project.code, name: project.name, status: project.status },
      totalItems: cutItems.length,
      items: cutItems.map((item) => {
        const door = doorById.get(item.doorId)
        return {
          ...item,
          cutLengthMm: Number(item.cutLengthMm),
          door: door ? { ...door, rawWidthMm: Number(door.rawWidth), rawHeightMm: Number(door.rawHeight) } : null,
        }
      }),
    }
  }

  /**
   * Chi tiết sơ đồ cắt (cuttingPatterns) của 1 loại cây.
   *   - SHOP_OWNER: xem được từ QUOTED trở đi.
   *       QUOTED -> bản XEM TRƯỚC tính tại chỗ (isPreview = true), không ghi DB.
   *       Đã chốt -> sơ đồ đã lưu (isPreview = false).
   *   - WORKSHOP_FABRICATOR / QC_INSPECTOR: CHỈ xem được khi dự án ở PRODUCTION_CONFIRMED.
   *   - SURVEYING: không ai xem được.
   */
  async findOne(projectId: string, ruleId: string, role: UserRole) {
    const status = await this.getProjectStatus(projectId)

    if (status === ProjectStatus.SURVEYING) {
      throw new BadRequestException('Dự án còn đang khảo sát (SURVEYING), chưa có sơ đồ cắt')
    }

    if (role !== UserRole.SHOP_OWNER && status !== ProjectStatus.PRODUCTION_CONFIRMED) {
      throw new BadRequestException('Thợ cắt / QC chỉ xem được sơ đồ cắt chi tiết khi dự án ở PRODUCTION_CONFIRMED')
    }

    // Chủ xưởng xem khi QUOTED: tính bản xem trước tại chỗ (đã áp dụng trim + kerf / số dư đã chỉnh)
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

  /**
   * Tình trạng kiểm tra cây nhôm: từng loại cây đã có dòng ProjectProfileTrim (thợ cắt đã nhập trim hoặc
   * nhập trimMm = 0 cho cây tốt) hay chưa. Dự án QUOTED lấy loại cây từ bản xem trước, dự án đã chốt lấy từ sơ đồ đã lưu.
   */
  async getInspection(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        status: true,
        assignedFabricator: { select: { id: true, fullName: true, phone: true } },
      },
    })
    if (!project) throw new NotFoundException('Không tìm thấy dự án')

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
      /** true khi dự án còn QUOTED: lúc này thợ cắt còn kiểm tra / nhập được */
      applicable: project.status === ProjectStatus.QUOTED,
      assignedFabricator: project.assignedFabricator,
      totalProfileTypes: profiles.length,
      inspectedProfileTypes: inspectedCount,
      /** true khi mọi loại cây đều đã kiểm tra */
      completed: profiles.length > 0 && inspectedCount === profiles.length,
      lastInspectedAt,
      pendingProfiles: profiles.filter((p) => !p.isInspected),
      profiles,
    }
  }

  // ===========================================================================
  // 3. THỢ CẮT NHẬP PHẦN HỎNG / MÉO, CHẠY LẠI RIÊNG 1 LOẠI CÂY
  // ===========================================================================

  /**
   * Thợ cắt nhập `trimMm` (phần hỏng/méo đã gọt bỏ ở đầu cây) cho 1 loại cây.
   * Chiều dài khả dụng = standardLengthMm - trimMm. Nhập 0 để quay về cây tốt.
   *   - Chỉ dự án QUOTED (trước khi chốt đơn) mới được nhập; lưu vào ProjectProfileTrim và trả bản xem trước.
   * Chỉ thợ cắt ĐƯỢC GIAO dự án mới nhập được.
   */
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

    return this.adjustTrimBeforeConfirm(projectId, ruleId, dto, userId)
  }

  /** QUOTED: kiểm tra kho trước khi chốt đơn. Chạy thử thuật toán với số mới, hợp lệ mới lưu. */
  private async adjustTrimBeforeConfirm(projectId: string, ruleId: string, dto: AdjustTrimDto, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      // Kiểm tra lại trong transaction: chủ xưởng có thể vừa bấm chốt
      const current = await tx.project.findUnique({ where: { id: projectId }, select: { status: true } })
      if (current?.status !== ProjectStatus.QUOTED) {
        throw new ConflictException('Trạng thái dự án vừa thay đổi, hãy tải lại và thử lại')
      }

      // Chạy thử với số trim mới (có thanh dài hơn cây khả dụng thì ném 400 và không lưu gì)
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

  // ===========================================================================
  // 4. CHỦ XƯỞNG CHỈNH LƯỠI CƯA / SỐ DƯ MONG MUỐN, CHẠY LẠI THUẬT TOÁN
  // ===========================================================================

  /**
   * Chủ xưởng chỉnh lưỡi cưa, số dư mong muốn và/hoặc strategy của RIÊNG 1 loại cây,
   * khi dự án còn QUOTED. Chạy thử thuật toán với số mới (lỗi thì không lưu), hợp lệ mới lưu rồi trả bản xem trước mới.
   *   - Số này theo dự án, KHÔNG đổi danh mục ProfileProductionRule.
   *   - Lưu vào 1 dòng CutListPlan của loại cây (cài đặt, không phải sơ đồ chính thức khi còn QUOTED).
   *   - Phần hỏng thợ cắt đã nhập (trimMm) được giữ nguyên.
   *   - Field nào không gửi thì giữ giá trị hiện tại (đã chỉnh trước đó, hoặc mặc định).
   */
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

      // Giá trị chủ xưởng đã chỉnh trước đó (undefined = chưa chỉnh), đọc trước khi ghi
      const before = (await this.loadCutSettings(tx, projectId)).get(ruleId)

      // Chạy thử với số mới: có thanh dài hơn cây khả dụng thì ném 400 và không lưu gì
      const { plans, list } = await this.buildPreview(projectId, tx, undefined, new Map([[ruleId, override]]))
      const plan = plans.find((p) => p.ruleId === ruleId)
      const meta = list.find((l) => l.ruleId === ruleId)
      if (!plan || !meta) {
        throw new NotFoundException('Loại cây này không nằm trong danh sách cây cần cắt của dự án')
      }

      // Chỉ lưu field chủ xưởng ĐÃ chỉnh (lần này hoặc các lần trước). Field chưa chỉnh để null để luôn đọc lại
      // từ danh mục cây nhôm (VD chủ xưởng đổi pieceAllowanceMm của cây thì dự án QUOTED dùng giá trị mới ngay).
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

  /**
   * Reset sơ đồ về mặc định khi dự án còn QUOTED:
   *   - Xóa mọi cài đặt kerf / số dư chủ xưởng đã chỉnh (lưỡi cưa về 3mm, số dư về theo danh mục).
   *   - Đưa phần hỏng thợ cắt đã nhập về 0mm (giữ nguyên trạng thái "đã kiểm tra").
   * Trả danh sách bản xem trước mới của cả dự án.
   */
  async resetCutSettings(projectId: string, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({ where: { id: projectId }, select: { status: true } })
      if (!project) throw new NotFoundException('Không tìm thấy dự án')
      if (project.status !== ProjectStatus.QUOTED) {
        throw new BadRequestException('Chỉ reset sơ đồ khi dự án đang ở trạng thái QUOTED')
      }

      // QUOTED thì CutListPlan chỉ là cài đặt nên xóa hết là an toàn
      const cleared = await tx.cutListPlan.deleteMany({ where: { projectId } })
      const trimmed = await tx.projectProfileTrim.updateMany({
        where: { projectId, trimMm: { gt: 0 } },
        data: { trimMm: 0, note: null },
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
}
