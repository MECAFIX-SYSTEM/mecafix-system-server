/**
 * optimize-cutting.ts - Tối ưu cắt cho MỘT loại cây nhôm.
 *
 * Bước 1: xếp các thanh vào ÍT CÂY NHẤT, rồi dồn thanh vào các cây đầu cho đầy,
 *         đoạn dư tập trung xuống cây cuối để tái sử dụng (option1.ts). Dùng chung cho cả 2 chiến lược.
 * Bước 2: tính hao phí. Khác nhau duy nhất giữa 2 chiến lược:
 *   - MIN_STOCK_BARS (Option 1): mọi đoạn dư đều là hao phí.
 *   - PRIORITIZE_REUSABLE_OFFCUTS (Option 2): đoạn dư >= số dư mong muốn là phôi giữ lại (không tính hao phí),
 *     đoạn dư < số dư mong muốn mới tính hao phí.
 */
import { BadRequestException } from '@nestjs/common'
import { buildResult } from './build-result'
import { DEFAULT_KERF_MM, EPS } from './constants'
import { endLoss, round2 } from './helpers'
import { packOption1 } from './option1'
import { CutPieceInput, Item, OptimizeOptions, OptimizeResult } from './types'

/** Cộng hao lưỡi cưa vào từng thanh TRƯỚC khi xếp */
function toItems(pieces: CutPieceInput[], kerfMm: number): Item[] {
  return pieces.map((piece) => {
    const angleLeft = piece.cutAngleLeft ?? 45
    const angleRight = piece.cutAngleRight ?? 45
    const lossMm = endLoss(angleLeft, kerfMm) + endLoss(angleRight, kerfMm)
    return { piece, length: piece.length, lossMm, size: piece.length + lossMm, angleLeft, angleRight }
  })
}

/**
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
  const capacity = stockLength - trimMm
  // Chỉ Option 2 dùng số dư mong muốn; Option 1 luôn = 0 (mọi đoạn dư là hao phí)
  const allowance = options.strategy === 'PRIORITIZE_REUSABLE_OFFCUTS' ? (options.allowanceMm ?? 0) : 0

  if (capacity <= 0) {
    throw new BadRequestException(`Phần méo ${trimMm}mm lớn hơn hoặc bằng chiều dài cây ${stockLength}mm`)
  }
  if (pieces.length === 0) return { totalStockBars: 0, wastePercentage: 0, cuttingPatterns: [] }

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

  return buildResult({
    bars: packOption1(sortedDesc, capacity), // ít cây nhất + dồn dư xuống cây cuối
    stockLength,
    capacity,
    trimMm,
    allowance,
  })
}
