/**
 * cutlist.service.ts - NGHIỆP VỤ TỐI ƯU CẮT NHÔM CHO DỰ ÁN
 *
 * LUỒNG:
 *   0. Số đo từng bộ cửa (Door.componentMeasurements) được BÓC TÁCH thành các thanh nhôm cần cắt
 *      bởi `buildCutItems` (cut-item-builder.ts): khung bao theo phủ bì, cánh theo hướng mở trong/ngoài
 *      để chọn đúng mã nhôm, kèm ký hiệu bút lông (D01-KBĐ, D01-CĐ1...).
 *   1. Chủ xưởng chốt đơn: QUOTED -> PRODUCTION_CONFIRMED.
 *      `confirmProduction()` bóc tách + ghi DoorCutItem + chạy tối ưu TOÀN BỘ loại cây + đổi trạng thái
 *      trong 1 transaction. Lỗi ở đâu thì không có gì bị đổi.
 *   1b. Dự án đã chuyển trạng thái bằng đường khác (chưa có sơ đồ): `rebuildPlan()` tạo bù, KHÔNG đổi trạng thái.
 *   2. Thợ cắt / chủ xưởng / QC xem danh sách loại cây cần cắt (`findByProject`) và chi tiết từng loại (`findOne`).
 *      Dự án còn QUOTED (chưa chốt) thì xem được bản XEM TRƯỚC (isPreview = true), tính tại chỗ từ số đo, không ghi DB.
 *   3. Cây nhôm nhập về bị méo: thợ cắt nhập `trimMm` (`adjustTrim`), chạy lại RIÊNG loại cây đó.
 *
 * THỨ TỰ HIỂN THỊ: Loại cửa (cửa đi -> cửa sổ -> ô fix) -> Khung bao trước, Cánh sau -> mã cây nhôm.
 * Thuật toán nằm ở cutting-optimizer.ts (hàm thuần). Service này chỉ lo DB.
 * Số dư mong muốn (ProfileProductionRule.pieceAllowanceMm) được truyền vào thuật toán và lưu vào CutListPlan.pieceAllowanceMm.
 * Sơ đồ cũ đã chốt trước khi sửa lỗi này có pieceAllowanceMm = 0: chủ xưởng gọi POST .../rebuild để tính lại.
 */
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { DoorType, Prisma, ProfileRole, ProjectStatus, SupportedSwing } from '@prisma/client'
import { PrismaService } from '../../database/prisma.service'
import { CutPieceInput, DEFAULT_KERF_MM, optimizeCutting } from '../../common/utils/cutting-optimizer'
import { AdjustTrimDto } from './dto/adjust-trim.dto'
import { buildCutItems } from './cut-item-builder'

/** Client dùng được cho cả PrismaService thường lẫn transaction (tx) */
type Db = Prisma.TransactionClient

/** Trạng thái dự án cho phép nhập số méo / tạo lại sơ đồ (chưa cắt xong thì còn chỉnh được) */
const PLAN_EDITABLE_STATUSES: ProjectStatus[] = [ProjectStatus.PRODUCTION_CONFIRMED, ProjectStatus.MANUFACTURING]

/** Các cột trả cho danh sách (không gồm cuttingPatterns cho nhẹ) */
const SUMMARY_SELECT = {
  id: true,
  projectId: true,
  ruleId: true,
  profileCode: true,
  profileName: true,
  totalStockBars: true,
  wastePercentage: true,
  kerfMm: true,
  trimMm: true,
  pieceAllowanceMm: true,
  updatedAt: true,
} satisfies Prisma.CutListPlanSelect

/** Loại cây sau khi gắn thông tin phân loại (kết quả của enrich) */
type Enriched<T> = T & {
  doorType: DoorType | null
  role: ProfileRole | null
  supportedSwing: SupportedSwing | null
  totalPieces: number
  cutSequence: number
}

/** 1 dòng danh sách của bản XEM TRƯỚC (chưa lưu DB nên id và updatedAt là null) */
interface PreviewSummaryRow {
  id: string | null
  projectId: string
  ruleId: string
  profileCode: string
  profileName: string
  totalStockBars: number
  wastePercentage: number
  kerfMm: number
  trimMm: number
  pieceAllowanceMm: number
  updatedAt: Date | null
}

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
      select: { id: true, doorType: true, role: true, supportedSwing: true },
    })
    const ruleMap = new Map(rules.map((r) => [r.id, r]))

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
          totalPieces: counts.get(p.ruleId) ?? 0,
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
   * Trả cả `items` (chi tiết cắt kèm ký hiệu) lẫn `plans` (sơ đồ cắt).
   * Dùng chung cho chốt đơn (ghi lại) và xem trước khi dự án còn QUOTED (không ghi).
   */
  private async buildPlans(db: Db, projectId: string) {
    const items = await buildCutItems(db, projectId)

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

      // Số dư mong muốn của chủ xưởng cho loại cây này (bước 2 của thuật toán). 0 = chỉ cắt kín nhất
      const allowanceMm = Number(rule.pieceAllowanceMm)
      const result = optimizeCutting(this.toPieces(list), Number(rule.standardLengthMm), {
        kerfMm: DEFAULT_KERF_MM,
        trimMm: 0,
        allowanceMm,
      })
      plans.push({
        projectId,
        ruleId,
        profileCode: rule.profileCode,
        profileName: rule.profileName,
        totalStockBars: result.totalStockBars,
        wastePercentage: result.wastePercentage,
        cuttingPatterns: result.cuttingPatterns as unknown as Prisma.InputJsonValue,
        kerfMm: DEFAULT_KERF_MM,
        trimMm: 0,
        pieceAllowanceMm: allowanceMm, // lưu lại để adjustTrim chạy lại đúng số dư đã dùng lúc chốt
      })
    }

    return { plans, items }
  }

  /**
   * Bóc tách + tối ưu + GHI DB (DoorCutItem và CutListPlan, ghi đè bản cũ).
   * Nhận `db` để chạy chung transaction với bước đổi trạng thái dự án.
   * Mặc định lưỡi cưa 3mm, trimMm = 0. Thợ cắt nhập số méo sau nếu cần.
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
    return this.prisma.$transaction(
      async (tx) => {
        const project = await tx.project.findUnique({ where: { id: projectId }, select: { status: true } })
        if (!project) throw new NotFoundException('Không tìm thấy dự án')
        if (project.status !== ProjectStatus.QUOTED) {
          throw new BadRequestException('Chỉ chốt sản xuất được khi dự án đang ở trạng thái QUOTED')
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
            },
          },
        })

        const rows = await tx.cutListPlan.findMany({ where: { projectId }, select: SUMMARY_SELECT })
        const saved = await this.enrich(tx, rows)
        return saved.map((r) => ({ ...r, isPreview: false }))
      },
      // Quy hoạch động có thể chạy lâu với dự án lớn, mặc định 5s là không đủ
      { maxWait: 10_000, timeout: 60_000 },
    )
  }

  /**
   * Tạo bù / tạo lại sơ đồ cắt cho dự án ĐÃ qua bước chốt đơn (PRODUCTION_CONFIRMED hoặc MANUFACTURING).
   * KHÔNG đổi trạng thái. trimMm của mọi loại cây được đặt lại về 0.
   * Đã có thanh nào được cắt (isCut) thì chặn.
   */
  async rebuildPlan(projectId: string, userId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const project = await tx.project.findUnique({ where: { id: projectId }, select: { status: true } })
        if (!project) throw new NotFoundException('Không tìm thấy dự án')
        if (!PLAN_EDITABLE_STATUSES.includes(project.status)) {
          throw new BadRequestException(
            'Chỉ tạo lại sơ đồ được khi dự án ở PRODUCTION_CONFIRMED hoặc MANUFACTURING. Dự án QUOTED hãy dùng API chốt sản xuất',
          )
        }

        const cutCount = await tx.doorCutItem.count({ where: { projectId, isCut: true } })
        if (cutCount > 0) {
          throw new ConflictException('Dự án đã có thanh được cắt, không thể tạo lại sơ đồ')
        }

        const plans = await this.optimizeInTx(tx, projectId)

        await tx.auditLog.create({
          data: {
            userId,
            action: 'REBUILD_CUT_LIST',
            targetEntity: 'Project',
            targetId: projectId,
            metaData: {
              profileTypes: plans.length,
              totalStockBars: plans.reduce((sum, p) => sum + p.totalStockBars, 0),
            },
          },
        })

        const rows = await tx.cutListPlan.findMany({ where: { projectId }, select: SUMMARY_SELECT })
        const saved = await this.enrich(tx, rows)
        return saved.map((r) => ({ ...r, isPreview: false }))
      },
      { maxWait: 10_000, timeout: 60_000 },
    )
  }

  // ===========================================================================
  // 2. XEM (THỢ CẮT + CHỦ XƯỞNG)
  // ===========================================================================

  /**
   * XEM TRƯỚC khi dự án còn QUOTED: bóc tách từ số đo các bộ cửa và chạy thuật toán, KHÔNG ghi DB,
   * KHÔNG đổi trạng thái. Kết quả có isPreview = true, id/updatedAt/createdAt = null.
   * Lỗi dữ liệu (thiếu cây nhôm trong danh mục, cửa chưa đo...) được ném ra thành 400 kèm mô tả rõ.
   */
  private async buildPreview(projectId: string) {
    const { plans, items } = await this.buildPlans(this.prisma, projectId)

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
      totalStockBars: p.totalStockBars,
      wastePercentage: Number(p.wastePercentage),
      kerfMm: DEFAULT_KERF_MM,
      trimMm: 0,
      pieceAllowanceMm: Number(p.pieceAllowanceMm ?? 0),
      updatedAt: null,
    }))
    const list = (await this.enrich(this.prisma, summaries, pieceCounts)).map((r) => ({ ...r, isPreview: true }))
    return { plans, list }
  }

  /**
   * Danh sách loại cây cần cắt của dự án, đã sắp theo thứ tự cắt.
   *   - Đã chốt sản xuất (có sơ đồ trong DB): trả sơ đồ đã lưu, isPreview = false.
   *   - Còn QUOTED, chưa chốt: trả bản XEM TRƯỚC tính tại chỗ (không lưu), isPreview = true.
   *   - Còn lại (SURVEYING...): trả mảng rỗng, không phải lỗi.
   */
  async findByProject(projectId: string) {
    const status = await this.getProjectStatus(projectId)

    const rows = await this.prisma.cutListPlan.findMany({ where: { projectId }, select: SUMMARY_SELECT })
    if (rows.length > 0) {
      const saved = await this.enrich(this.prisma, rows)
      return saved.map((r) => ({ ...r, isPreview: false }))
    }

    if (status !== ProjectStatus.QUOTED) return []
    return (await this.buildPreview(projectId)).list
  }

  /** Chi tiết sơ đồ cắt (cuttingPatterns) của 1 loại cây. Dự án còn QUOTED thì trả bản xem trước. */
  async findOne(projectId: string, ruleId: string) {
    const status = await this.getProjectStatus(projectId)

    const plan = await this.prisma.cutListPlan.findUnique({ where: { projectId_ruleId: { projectId, ruleId } } })
    if (plan) return this.enrichOne(plan)

    if (status === ProjectStatus.QUOTED) {
      const { plans, list } = await this.buildPreview(projectId)
      const target = plans.find((p) => p.ruleId === ruleId)
      const meta = list.find((l) => l.ruleId === ruleId)
      if (target && meta) {
        return {
          ...target,
          id: null,
          createdAt: null,
          updatedAt: null,
          doorType: meta.doorType,
          role: meta.role,
          supportedSwing: meta.supportedSwing,
          totalPieces: meta.totalPieces,
          cutSequence: meta.cutSequence,
          isPreview: true,
        }
      }
    }
    throw new NotFoundException('Loại cây này chưa có sơ đồ cắt')
  }

  /** Enrich 1 loại cây nhưng `cutSequence` phải đúng vị trí trong CẢ dự án, nên lấy danh sách đầy đủ rồi chọn. */
  private async enrichOne<T extends { projectId: string; ruleId: string; profileCode: string }>(plan: T) {
    const all = await this.prisma.cutListPlan.findMany({
      where: { projectId: plan.projectId },
      select: SUMMARY_SELECT,
    })
    const sequenced = await this.enrich(this.prisma, all)
    const meta = sequenced.find((s) => s.ruleId === plan.ruleId)
    return {
      ...plan,
      doorType: meta?.doorType ?? null,
      role: meta?.role ?? null,
      supportedSwing: meta?.supportedSwing ?? null,
      totalPieces: meta?.totalPieces ?? 0,
      cutSequence: meta?.cutSequence ?? 0,
      isPreview: false,
    }
  }

  // ===========================================================================
  // 3. THỢ CẮT NHẬP PHẦN MÉO, CHẠY LẠI RIÊNG 1 LOẠI CÂY
  // ===========================================================================

  /**
   * Thợ cắt nhập `trimMm` cho 1 loại cây. Chiều dài khả dụng = standardLengthMm - trimMm.
   * Chỉ chạy lại loại cây này, các loại khác giữ nguyên. Nhập 0 để quay về cây thẳng.
   */
  async adjustTrim(projectId: string, ruleId: string, dto: AdjustTrimDto, userId: string) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { status: true } })
    if (!project) throw new NotFoundException('Không tìm thấy dự án')
    if (!PLAN_EDITABLE_STATUSES.includes(project.status)) {
      throw new BadRequestException('Chỉ nhập phần méo được khi dự án đang chờ sản xuất hoặc đang gia công')
    }

    const plan = await this.prisma.cutListPlan.findUnique({ where: { projectId_ruleId: { projectId, ruleId } } })
    if (!plan) throw new NotFoundException('Loại cây này chưa có sơ đồ cắt')

    const [items, rule] = await Promise.all([
      this.prisma.doorCutItem.findMany({ where: { projectId, ruleId } }),
      this.prisma.profileProductionRule.findUnique({ where: { id: ruleId } }),
    ])
    if (!rule) throw new NotFoundException(`Không tìm thấy loại cây nhôm ${ruleId} (đã bị xóa?)`)
    if (items.length === 0) throw new NotFoundException('Loại cây này không còn chi tiết cắt nào')

    // Đã cắt rồi thì sơ đồ cũ đang được dùng, không được đổi nữa
    if (items.some((i) => i.isCut)) {
      throw new ConflictException('Loại cây này đã có thanh được cắt, không thể chạy lại sơ đồ')
    }

    const result = optimizeCutting(this.toPieces(items), Number(rule.standardLengthMm), {
      kerfMm: Number(plan.kerfMm),
      trimMm: dto.trimMm,
      // Giữ đúng số dư mong muốn đã lưu lúc chốt (không đổi khi chủ xưởng sửa danh mục sau đó)
      allowanceMm: Number(plan.pieceAllowanceMm),
    })

    const [updated] = await this.prisma.$transaction([
      this.prisma.cutListPlan.update({
        where: { id: plan.id },
        data: {
          trimMm: dto.trimMm,
          totalStockBars: result.totalStockBars,
          wastePercentage: result.wastePercentage,
          cuttingPatterns: result.cuttingPatterns as unknown as Prisma.InputJsonValue,
        },
      }),
      this.prisma.auditLog.create({
        data: {
          userId,
          action: 'ADJUST_TRIM',
          targetEntity: 'CutListPlan',
          targetId: plan.id,
          metaData: {
            ruleId,
            profileCode: plan.profileCode,
            trimMmBefore: Number(plan.trimMm),
            trimMmAfter: dto.trimMm,
            totalStockBarsBefore: plan.totalStockBars,
            totalStockBarsAfter: result.totalStockBars,
          },
        },
      }),
    ])
    return this.enrichOne(updated)
  }
}
