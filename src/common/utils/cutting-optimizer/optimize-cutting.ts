/**
 * optimize-cutting.ts - HÀM CHÍNH, chỉ điều phối 3 tầng. Chi tiết từng tầng nằm ở file riêng:
 *   min-bars.ts  Tầng 1  luật thép: ít cây nhất
 *   option1.ts   Tầng 2a Option 1: vắt kiệt, rác dồn xuống cây cuối
 *   option2.ts   Tầng 2b Option 2: gom phôi, khóa trần số cây = Option 1; Tầng 3 trả null để fallback
 */
import { BadRequestException } from '@nestjs/common'
import { buildResult } from './build-result'
import { DEFAULT_KERF_MM, EPS } from './constants'
import { endLoss, round2 } from './helpers'
import { packOption1 } from './option1'
import { pickReusableLayout } from './option2'
import { CutPieceInput, Item, Option2Failure, OptimizeOptions, OptimizeResult } from './types'

/** Cộng hao lưỡi cưa vào từng thanh TRƯỚC khi tính tổ hợp */
function toItems(pieces: CutPieceInput[], kerfMm: number): Item[] {
  return pieces.map((piece) => {
    const angleLeft = piece.cutAngleLeft ?? 45
    const angleRight = piece.cutAngleRight ?? 45
    const lossMm = endLoss(angleLeft, kerfMm) + endLoss(angleRight, kerfMm)
    return { piece, length: piece.length, lossMm, size: piece.length + lossMm, angleLeft, angleRight }
  })
}

/**
 * Tối ưu cắt cho MỘT loại cây nhôm.
 * @param pieces       các thanh cần cắt (đã bung quantity)
 * @param stockLength  chiều dài cây nguyên (mm)
 */
export function optimizeCutting(
  pieces: CutPieceInput[],
  stockLength: number,
  options: OptimizeOptions = {},
): OptimizeResult {
  const kerfMm = options.kerfMm ?? DEFAULT_KERF_MM
  const trimMm = options.trimMm ?? 0
  const strategy = options.strategy ?? 'MIN_STOCK_BARS'
  const capacity = stockLength - trimMm

  // Option 1 bỏ qua allowance hoàn toàn. Chỉ Option 2 mới dùng
  const wantsReusable = strategy === 'PRIORITIZE_REUSABLE_OFFCUTS' && (options.allowanceMm ?? 0) > 0
  const allowance = wantsReusable ? (options.allowanceMm ?? 0) : 0

  if (capacity <= 0) {
    throw new BadRequestException(`Phần méo ${trimMm}mm lớn hơn hoặc bằng chiều dài cây ${stockLength}mm`)
  }
  if (pieces.length === 0) {
    return {
      totalStockBars: 0,
      wastePercentage: 0,
      cuttingPatterns: [],
      fellBackToMinBars: false,
      option2Failure: null,
      notice: null,
      reusableOffcutTotalMm: 0,
    }
  }

  const items = toItems(pieces, kerfMm)

  const tooLong = items.find((item) => item.size > capacity + EPS)
  if (tooLong) {
    throw new BadRequestException(
      `Thanh ${tooLong.piece.pieceLabel} dài ${tooLong.length}mm (cộng hao lưỡi cưa là ${round2(tooLong.size)}mm) ` +
        `vượt chiều dài khả dụng của cây ${round2(capacity)}mm`,
    )
  }

  // Thanh dài xếp trước: khó xếp hơn nên đặt trước
  const sortedDesc = [...items].sort((a, b) => b.size - a.size)

  // Tầng 1 + 2a: Option 1 luôn được tính, là nền móng và là trần số cây
  const option1 = packOption1(sortedDesc, capacity)

  // Tầng 2b + 3: Option 2, không ra phôi thì giữ nguyên Option 1 và báo lý do
  const reusableLayout = wantsReusable ? pickReusableLayout(sortedDesc, capacity, allowance, option1) : null

  let option2Failure: Option2Failure | null = null
  if (wantsReusable && reusableLayout === null) {
    option2Failure = allowance >= capacity ? 'ALLOWANCE_TOO_LARGE' : 'NO_REUSABLE_OFFCUT'
  }

  return buildResult({
    bars: reusableLayout ?? option1,
    stockLength,
    capacity,
    trimMm,
    allowance,
    reusableMode: reusableLayout !== null,
    option2Failure,
  })
}
