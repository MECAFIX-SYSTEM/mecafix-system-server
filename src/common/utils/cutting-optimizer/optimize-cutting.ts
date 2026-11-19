/**
 * optimize-cutting.ts - Tối ưu cắt cho MỘT loại cây nhôm.
 *
 * Bước 1: xếp các thanh vào ÍT CÂY NHẤT, rồi dồn thanh vào các cây đầu cho đầy,
 *         đoạn dư tập trung xuống cây cuối để tái sử dụng (option1.ts). Dùng chung cho cả 2 chiến lược.
 *         Nếu các cây có số méo KHÁC NHAU (options.barTrims) thì xếp theo chiều dài khả dụng riêng từng cây (mixed-capacity.ts).
 * Bước 2: tính hao phí. Khác nhau duy nhất giữa 2 chiến lược:
 *   - MIN_STOCK_BARS (Option 1): mọi đoạn dư đều là hao phí.
 *   - PRIORITIZE_REUSABLE_OFFCUTS (Option 2): đoạn dư >= số dư mong muốn là phôi giữ lại (không tính hao phí),
 *     đoạn dư < số dư mong muốn mới tính hao phí.
 */
import { BadRequestException } from '@nestjs/common'
import { buildResult } from './build-result'
import { DEFAULT_KERF_MM, EPS } from './constants'
import { endLoss, round2 } from './helpers'
import { packMinimumWaste } from './min-bars'
import { packIntoFixedBars } from './mixed-capacity'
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
 * Mỗi cây có số méo riêng: thử dùng n cây đầu (n tăng dần từ cận dưới), n đầu tiên xếp được là ít nhất.
 * Cây không có trong barTrims là cây mới lấy ra, dùng số méo mặc định.
 */
function packWithBarTrims(sortedDesc: Item[], stockLength: number, baseTrim: number, barTrims: number[]) {
  const trimOf = (k: number) => barTrims[k] ?? baseTrim
  const bestCapacity = stockLength - Math.min(baseTrim, ...barTrims)
  const lower = packMinimumWaste(sortedDesc, bestCapacity).length
  const maxBars = Math.max(barTrims.length, lower) + sortedDesc.length

  for (let n = lower; n <= maxBars; n++) {
    const trims = Array.from({ length: n }, (_, k) => trimOf(k))
    const caps = trims.map((t) => stockLength - t)

    if (trims.every((t) => t === trims[0])) {
      // Các cây giống hệt nhau: dùng thuật toán tối ưu chính xác như cũ
      if (sortedDesc[0].size > caps[0] + EPS) continue
      const bars = packOption1(sortedDesc, caps[0])
      if (bars.length <= n) return { bars, trims: bars.map(() => trims[0]), sortByFill: true }
      continue
    }

    if (sortedDesc[0].size > Math.max(...caps) + EPS) continue
    const bars = packIntoFixedBars(sortedDesc, caps)
    if (bars) {
      // Loai cay rong cuoi (khong co thanh nao): chi bo khoi tong hop, du lieu kiem tra
      // cua chung van giu trong ProjectProfileTrim.note (do keepStored=true) de khong mat lich su.
      // QC can xem lai neu so cay thay doi sau khi nhap meo.
      while (bars.length > 1 && bars[bars.length - 1].length === 0) bars.pop()
      return { bars, trims: trims.slice(0, bars.length), sortByFill: false }
    }
  }
  throw new BadRequestException('Không xếp được các thanh vào những cây nhôm đã kiểm tra (số méo từng cây quá lớn)')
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
  const barTrims = (options.barTrims ?? []).map((t) => Math.max(0, t))
  const capacity = stockLength - trimMm
  // Chỉ Option 2 dùng số dư mong muốn; Option 1 luôn = 0 (mọi đoạn dư là hao phí)
  const allowance = options.strategy === 'PRIORITIZE_REUSABLE_OFFCUTS' ? (options.allowanceMm ?? 0) : 0

  if (capacity <= 0) {
    throw new BadRequestException(`Phần méo ${trimMm}mm lớn hơn hoặc bằng chiều dài cây ${stockLength}mm`)
  }
  if (barTrims.some((t) => t >= stockLength)) {
    throw new BadRequestException(`Có cây méo từ ${stockLength}mm trở lên, lớn hơn hoặc bằng chiều dài cây`)
  }
  if (pieces.length === 0) return { totalStockBars: 0, wastePercentage: 0, cuttingPatterns: [] }

  const items = toItems(pieces, kerfMm)

  // Cây khả dụng dài nhất (cây ít méo nhất)
  const maxCapacity = barTrims.length > 0 ? stockLength - Math.min(trimMm, ...barTrims) : capacity
  const tooLong = items.find((item) => item.size > maxCapacity + EPS)
  if (tooLong) {
    throw new BadRequestException(
      `Thanh ${tooLong.piece.pieceLabel} dài ${tooLong.length}mm (cộng hao lưỡi cưa là ${round2(tooLong.size)}mm) ` +
        `vượt chiều dài khả dụng của cây ${round2(maxCapacity)}mm`,
    )
  }

  // Thanh dài xếp trước: khó xếp hơn nên đặt trước
  const sortedDesc = [...items].sort((a, b) => b.size - a.size)

  if (barTrims.length === 0) {
    const bars = packOption1(sortedDesc, capacity) // ít cây nhất + dồn dư xuống cây cuối
    return buildResult({ bars, stockLength, trims: bars.map(() => trimMm), allowance, sortByFill: true })
  }

  const packed = packWithBarTrims(sortedDesc, stockLength, trimMm, barTrims)
  return buildResult({
    bars: packed.bars,
    stockLength,
    trims: packed.trims,
    allowance,
    sortByFill: packed.sortByFill,
  })
}
