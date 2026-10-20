/**
 * cutlist.service.ts - NGHIỆP VỤ TỐI ƯU CẮT NHÔM CHO DỰ ÁN
 *
 * LUỒNG MỚI:
 *   1. Chủ xưởng chốt đơn: QUOTED -> PRODUCTION_CONFIRMED.
 *      `confirmProduction()` chạy tối ưu cho TOÀN BỘ loại cây + đổi trạng thái trong 1 transaction.
 *      Tối ưu lỗi thì trạng thái không đổi.
 *   2. Thợ cắt / chủ xưởng xem danh sách loại cây cần cắt (`findByProject`) và chi tiết từng loại (`findOne`).
 *   3. Cây nhôm nhập về bị méo: thợ cắt nhập `trimMm` (`adjustTrim`).
 *      Hệ thống lấy chiều dài chuẩn (standardLengthMm, 5800) trừ phần méo rồi chạy lại RIÊNG loại cây đó.
 *
 * Thuật toán nằm ở cutting-optimizer.ts (hàm thuần). Service này chỉ lo DB.
 */
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma, ProjectStatus } from '@prisma/client'
import { PrismaService } from '../../database/prisma.service'
import { CutPieceInput, DEFAULT_KERF_MM, optimizeCutting } from '../../common/utils/cutting-optimizer'
import { AdjustTrimDto } from './dto/adjust-trim.dto'

/** Client dùng được cho cả PrismaService thường lẫn transaction (tx) */
type Db = Prisma.TransactionClient

/** Trạng thái dự án cho phép thợ cắt nhập số méo (chưa cắt xong thì còn chỉnh được) */
const TRIM_EDITABLE_STATUSES: ProjectStatus[] = [ProjectStatus.PRODUCTION_CONFIRMED, ProjectStatus.MANUFACTURING]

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
  updatedAt: true,
} satisfies Prisma.CutListPlanSelect

@Injectable()
export class CutListService {
  constructor(private readonly prisma: PrismaService) {}

  /** Báo 404 nếu dự án không tồn tại (chỉ lấy cột id cho nhẹ) */
  private async assertProjectExists(projectId: string) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { id: true } })
    if (!project) throw new NotFoundException('Không tìm thấy dự án')
  }

  /** Bung quantity: 1 dòng DoorCutItem có quantity = 2 thành 2 thanh riêng, kèm góc cắt để tính hao lưỡi cưa */
  private toPieces(
    items: {
      cutLengthMm: Prisma.Decimal
      pieceLabel: string
      cutAngleLeft: number
      cutAngleRight: number
      quantity: number
    }[],
  ): CutPieceInput[] {
    return items.flatMap((item) =>
      Array.from({ length: item.quantity }, () => ({
        length: Number(item.cutLengthMm),
        pieceLabel: item.pieceLabel,
        cutAngleLeft: item.cutAngleLeft,
        cutAngleRight: item.cutAngleRight,
      })),
    )
  }

  // ===========================================================================
  // 1. TỰ ĐỘNG TỐI ƯU KHI CHỐT ĐƠN (QUOTED -> PRODUCTION_CONFIRMED)
  // ===========================================================================

  /**
   * Chạy tối ưu cho TOÀN BỘ loại cây của dự án, ghi đè sơ đồ cũ.
   * Nhận `db` để chạy chung transaction với bước đổi trạng thái dự án.
   * Module Project có thể gọi hàm này trong transaction của riêng nó.
   * Mặc định lưỡi cưa 3mm, chưa có phần méo (trimMm = 0). Thợ cắt sẽ nhập sau nếu nhôm nhập về bị méo.
   */
  async optimizeInTx(db: Db, projectId: string) {
    // Gom toàn bộ chi tiết cắt của dự án
    const items = await db.doorCutItem.findMany({ where: { projectId } })
    if (items.length === 0) {
      throw new BadRequestException('Dự án chưa có chi tiết cắt nhôm (DoorCutItem) để tối ưu')
    }

    // Phân loại theo từng loại cây: mỗi loại có mã và chiều dài riêng, phải tối ưu riêng
    const groups = new Map<string, typeof items>()
    for (const item of items) {
      const list = groups.get(item.ruleId)
      if (list) list.push(item)
      else groups.set(item.ruleId, [item])
    }

    // 1 query lấy thông tin mọi loại cây (tránh N+1)
    const rules = await db.profileProductionRule.findMany({ where: { id: { in: [...groups.keys()] } } })
    const ruleMap = new Map(rules.map((r) => [r.id, r]))

    const plans: Prisma.CutListPlanCreateManyInput[] = []
    for (const [ruleId, list] of groups) {
      const rule = ruleMap.get(ruleId)
      if (!rule) {
        // DoorCutItem chỉ trỏ logic tới ruleId (không có khóa ngoại) nên rule có thể đã bị xóa
        throw new NotFoundException(`Không tìm thấy loại cây nhôm ${ruleId} (đã bị xóa?)`)
      }
      const result = optimizeCutting(this.toPieces(list), Number(rule.standardLengthMm), {
        kerfMm: DEFAULT_KERF_MM,
        trimMm: 0,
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
      })
    }

    await db.cutListPlan.deleteMany({ where: { projectId } })
    await db.cutListPlan.createMany({ data: plans })
    return plans
  }

  /**
   * Chốt đơn sản xuất: chạy tối ưu + QUOTED -> PRODUCTION_CONFIRMED + AuditLog, tất cả trong 1 transaction.
   * Hàm này để module Project (chỗ đang xử lý chuyển trạng thái) gọi vào.
   */
  async confirmProduction(projectId: string, userId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const project = await tx.project.findUnique({ where: { id: projectId }, select: { status: true } })
        if (!project) throw new NotFoundException('Không tìm thấy dự án')
        if (project.status !== ProjectStatus.QUOTED) {
          throw new BadRequestException('Chỉ chốt sản xuất được khi dự án đang ở trạng thái QUOTED')
        }

        const plans = await this.optimizeInTx(tx, projectId)

        await tx.project.update({ where: { id: projectId }, data: { status: ProjectStatus.PRODUCTION_CONFIRMED } })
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

        return tx.cutListPlan.findMany({
          where: { projectId },
          select: SUMMARY_SELECT,
          orderBy: { profileCode: 'asc' },
        })
      },
      // Quy hoạch động có thể chạy lâu với dự án lớn, mặc định 5s là không đủ
      { maxWait: 10_000, timeout: 60_000 },
    )
  }

  // ===========================================================================
  // 2. XEM (THỢ CẮT + CHỦ XƯỞNG)
  // ===========================================================================

  /** Danh sách loại cây cần cắt của dự án. Chưa có thì trả mảng rỗng (không phải lỗi). */
  async findByProject(projectId: string) {
    await this.assertProjectExists(projectId)
    return this.prisma.cutListPlan.findMany({
      where: { projectId },
      select: SUMMARY_SELECT,
      orderBy: { profileCode: 'asc' },
    })
  }

  /** Chi tiết sơ đồ cắt (cuttingPatterns) của 1 loại cây */
  async findOne(projectId: string, ruleId: string) {
    await this.assertProjectExists(projectId)
    const plan = await this.prisma.cutListPlan.findUnique({ where: { projectId_ruleId: { projectId, ruleId } } })
    if (!plan) throw new NotFoundException('Loại cây này chưa có sơ đồ cắt')
    return plan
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
    if (!TRIM_EDITABLE_STATUSES.includes(project.status)) {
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

    // Chiều dài chuẩn (5800) trừ phần méo; thuật toán tự trừ trimMm khỏi chiều dài khả dụng
    const result = optimizeCutting(this.toPieces(items), Number(rule.standardLengthMm), {
      kerfMm: Number(plan.kerfMm),
      trimMm: dto.trimMm,
    })

    // Lưu kết quả + AuditLog trong cùng transaction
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
    return updated
  }
}
