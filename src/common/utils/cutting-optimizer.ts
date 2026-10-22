/**
 * cutting-optimizer.ts - THUẬT TOÁN TỐI ƯU CẮT NHÔM (hàm thuần, không đụng DB)
 *
 * Gom TẤT CẢ thanh cần cắt của 1 loại cây nhôm. Trước hết CỘNG HAO LƯỠI CƯA vào từng thanh
 * (chiếm chỗ = length + hao 2 đầu), sau đó mới tính tổ hợp trên cây nguyên (VD 5800mm).
 * Đoạn dư của 1 cây = chiều dài khả dụng - tổng chiếm chỗ các thanh trên cây đó.
 *
 * Số dư mong muốn của chủ xưởng (allowanceMm = pieceAllowanceMm của loại cây, VD 700mm). Chỉ có 2 trường hợp:
 *
 *   GIAI ĐOẠN 1 - BẰNG: tìm tổ hợp thanh sao cho đoạn dư của cây BẰNG ĐÚNG số dư mong muốn.
 *     Có tổ hợp thì chốt 1 cây theo tổ hợp đó (dư sát mong muốn nhất), rồi tìm tiếp trên các thanh còn lại.
 *     "Bằng" so sánh ở mức 1mm: dư 699,6 đến 700,4 đều là 700 (xem EQUAL_TOLERANCE_MM).
 *
 *   GIAI ĐOẠN 2 - BÉ HƠN: hết tổ hợp bằng mong muốn thì các thanh còn lại cắt sao cho dư càng ít càng tốt:
 *     mỗi cây chọn tổ hợp lấp đầy chiều dài cây nhất có thể. Cây kín nhất cắt trước, phần thừa dồn về cây cuối.
 *     Có đối chiếu thêm cách xếp Best Fit, cách nào ra ít cây hơn thì dùng.
 *
 * allowanceMm = 0 thì bỏ giai đoạn 1, chỉ cắt kín cây.
 *
 * Quy ước kích thước:
 *   - Chiều dài khả dụng 1 cây   = stockLength - trimMm (phần méo đã bỏ)
 *   - Hao lưỡi cưa mỗi đầu       = kerfMm (cắt 90°), kerfMm + 1,2mm (cắt 45°)
 *   - waste (của 1 cây)          = trimMm + kerfLossMm + offcutMm
 *
 * HIỆU SUẤT (wastePercentage): chỉ tính hao hụt thật. Cây có đoạn dư đạt mong muốn (isReusableOffcut = true)
 * là đầu mẩu chủ xưởng giữ lại dùng, không tính là hao. Nghĩa là hiệu suất phản ánh chất lượng giai đoạn 2.
 *
 * Thứ tự cây trong kết quả: cây lấp đầy nhất lên đầu (barIndex = 1).
 */
import { BadRequestException } from '@nestjs/common'

/** Bề dày lưỡi cưa mặc định (mm) */
export const DEFAULT_KERF_MM = 3
/** Hao thêm cho mỗi đầu cắt vát 45° (mm): đầu 45° hao kerf + 1,2 */
export const ANGLE_45_EXTRA_LOSS_MM = 1.2
/**
 * Sai số khi so "dư BẰNG mong muốn" (mm). 0,5 nghĩa là làm tròn đến 1mm: dư 699,6 đến 700,4 đều coi là 700.
 * Cần khoảng này vì hao lưỡi cưa có số lẻ (đầu 45° hao 4,2mm) nên tổng hiếm khi ra đúng 700,000.
 */
export const EQUAL_TOLERANCE_MM = 0.5

const EPS = 1e-6
/** Quy đổi sang đơn vị 0,1mm (số nguyên) để chạy quy hoạch động */
const SCALE = 10

export interface CutPieceInput {
  length: number
  pieceLabel: string
  cutAngleLeft?: number
  cutAngleRight?: number
}

export interface OptimizeOptions {
  /** Bề dày lưỡi cưa (mm). Mặc định DEFAULT_KERF_MM */
  kerfMm?: number
  /** Phần méo bỏ ở đầu cây (mm). Mặc định 0 */
  trimMm?: number
  /** Số dư cuối cây chủ xưởng mong muốn (mm), lấy từ pieceAllowanceMm. Mặc định 0 */
  allowanceMm?: number
  /** Sai số khi so "bằng" (mm). Mặc định EQUAL_TOLERANCE_MM */
  toleranceMm?: number
}

export interface CuttingCut {
  length: number
  pieceLabel: string
  cutAngleLeft: number
  cutAngleRight: number
  lossMm: number
}

export interface CuttingBar {
  barIndex: number
  stockLength: number
  trimMm: number
  kerfLossMm: number
  offcutMm: number
  waste: number
  /** true = đoạn dư đạt mong muốn của chủ xưởng (>= allowanceMm): đầu mẩu giữ lại dùng, không tính vào hao hụt */
  isReusableOffcut: boolean
  cuts: CuttingCut[]
}

export interface OptimizeResult {
  totalStockBars: number
  wastePercentage: number
  cuttingPatterns: CuttingBar[]
}

interface Item {
  piece: CutPieceInput
  length: number
  lossMm: number
  /** Chiếm chỗ trên cây = length + lossMm (đã cộng hao lưỡi cưa) */
  size: number
  angleLeft: number
  angleRight: number
}

const round2 = (n: number) => Math.round(n * 100) / 100

function endLoss(angle: number, kerfMm: number): number {
  return kerfMm + (angle === 90 ? 0 : ANGLE_45_EXTRA_LOSS_MM)
}

/**
 * Bảng tổng tập con (quy hoạch động, đơn vị 0,1mm, làm tròn LÊN nên không bao giờ vượt thực tế).
 * reach[s] = chỉ số thanh cuối cùng dùng để đạt tổng s (-1: không đạt được, -2: gốc s = 0).
 * Thanh xử lý theo thứ tự đưa vào (đã sắp giảm dần) nên khi nhiều tổ hợp cùng tổng sẽ ưu tiên thanh dài trước.
 */
function buildReach(items: Item[], maxSum: number) {
  const maxS = Math.max(0, Math.floor(maxSum * SCALE + EPS))
  const sizes = items.map((item) => Math.ceil(item.size * SCALE - EPS))
  const reach = new Int32Array(maxS + 1).fill(-1)
  reach[0] = -2
  for (let i = 0; i < sizes.length; i++) {
    const w = sizes[i]
    if (w > maxS) continue
    for (let s = maxS; s >= w; s--) {
      if (reach[s] === -1 && reach[s - w] !== -1) reach[s] = i
    }
  }
  return { reach, sizes, maxS }
}

function reconstruct(reach: Int32Array, sizes: number[], sum: number): number[] {
  const chosen: number[] = []
  for (let s = sum; s > 0;) {
    const i = reach[s]
    chosen.push(i)
    s -= sizes[i]
  }
  return chosen
}

/** Tổ hợp có tổng chiếm chỗ LỚN NHẤT mà không vượt `maxSum` (cắt kín cây nhất, dư ít nhất) */
function findFullestSubset(items: Item[], maxSum: number): number[] | null {
  const { reach, sizes, maxS } = buildReach(items, maxSum)
  for (let s = maxS; s >= 1; s--) {
    if (reach[s] !== -1) return reconstruct(reach, sizes, s)
  }
  return null
}

/** Tổ hợp có tổng chiếm chỗ BẰNG `target` (sai số `tolerance`), chọn tổng sát target nhất */
function findExactSubset(items: Item[], target: number, tolerance: number): number[] | null {
  if (target <= 0) return null
  const { reach, sizes, maxS } = buildReach(items, target + tolerance)
  const t = Math.round(target * SCALE)
  const maxDelta = Math.ceil(tolerance * SCALE - EPS)
  for (let d = 0; d <= maxDelta; d++) {
    for (const s of d === 0 ? [t] : [t - d, t + d]) {
      if (s >= 1 && s <= maxS && reach[s] !== -1) return reconstruct(reach, sizes, s)
    }
  }
  return null
}

/** Lấy các thanh theo chỉ số ra khỏi danh sách còn lại, trả về danh sách thanh đã lấy */
function takeItems(remaining: Item[], indexes: number[]): Item[] {
  const set = new Set(indexes)
  const taken = remaining.filter((_, i) => set.has(i))
  for (let i = remaining.length - 1; i >= 0; i--) if (set.has(i)) remaining.splice(i, 1)
  return taken
}

/** Xếp Best Fit Decreasing: dùng làm đối chứng để chắc chắn không dùng nhiều cây hơn mức cần thiết */
function bestFitPack(sortedDesc: Item[], capacity: number): Item[][] {
  const bins: { items: Item[]; used: number }[] = []
  for (const item of sortedDesc) {
    let target: (typeof bins)[number] | undefined
    for (const bin of bins) {
      if (bin.used + item.size <= capacity + EPS && (!target || bin.used > target.used)) target = bin
    }
    if (target) {
      target.items.push(item)
      target.used += item.size
    } else {
      bins.push({ items: [item], used: item.size })
    }
  }
  return bins.map((bin) => bin.items)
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
  const allowance = Math.max(0, options.allowanceMm ?? 0)
  const tolerance = Math.max(0, options.toleranceMm ?? EQUAL_TOLERANCE_MM)
  const capacity = stockLength - trimMm

  if (capacity <= 0) {
    throw new BadRequestException(`Phần méo ${trimMm}mm lớn hơn hoặc bằng chiều dài cây ${stockLength}mm`)
  }
  if (pieces.length === 0) return { totalStockBars: 0, wastePercentage: 0, cuttingPatterns: [] }

  // Cộng hao lưỡi cưa vào từng thanh TRƯỚC khi tính tổ hợp
  const items: Item[] = pieces.map((piece) => {
    const angleLeft = piece.cutAngleLeft ?? 45
    const angleRight = piece.cutAngleRight ?? 45
    const lossMm = endLoss(angleLeft, kerfMm) + endLoss(angleRight, kerfMm)
    return { piece, length: piece.length, lossMm, size: piece.length + lossMm, angleLeft, angleRight }
  })

  const tooLong = items.find((item) => item.size > capacity + EPS)
  if (tooLong) {
    throw new BadRequestException(
      `Thanh ${tooLong.piece.pieceLabel} dài ${tooLong.length}mm (cộng hao lưỡi cưa là ${round2(tooLong.size)}mm) ` +
        `vượt chiều dài khả dụng của cây ${round2(capacity)}mm`,
    )
  }

  // Thanh dài xếp trước: khi nhiều tổ hợp cùng tổng thì ưu tiên dùng thanh dài (khó xếp hơn)
  const remaining = [...items].sort((a, b) => b.size - a.size)
  const bars: Item[][] = []

  // GIAI ĐOẠN 1: dư BẰNG số mong muốn, tức tổng chiếm chỗ các thanh = chiều dài khả dụng - allowance
  if (allowance > 0 && allowance < capacity) {
    while (remaining.length > 0) {
      const chosen = findExactSubset(remaining, capacity - allowance, tolerance)
      if (!chosen) break
      bars.push(takeItems(remaining, chosen))
    }
  }

  // GIAI ĐOẠN 2: dư BÉ HƠN (không còn tổ hợp bằng mong muốn): cắt kín cây, dư càng ít càng tốt.
  // Đối chiếu thêm Best Fit Decreasing, cách nào ra ít cây hơn thì dùng (bằng nhau thì ưu tiên cách lấp kín từng cây).
  const baseline = bestFitPack([...remaining], capacity)
  const filled: Item[][] = []
  while (remaining.length > 0) {
    const chosen = findFullestSubset(remaining, capacity)
    // Không bao giờ null vì mọi thanh đều vừa 1 cây, phòng hờ để không lặp vô hạn
    filled.push(takeItems(remaining, chosen ?? [0]))
  }
  bars.push(...(baseline.length < filled.length ? baseline : filled))

  const usedOf = (bar: Item[]) => bar.reduce((sum, item) => sum + item.size, 0)
  bars.sort((a, b) => usedOf(b) - usedOf(a))

  const cuttingPatterns: CuttingBar[] = bars.map((bar, index) => {
    const cuts = [...bar]
      .sort((a, b) => b.length - a.length)
      .map((item): CuttingCut => ({
        length: item.length,
        pieceLabel: item.piece.pieceLabel,
        cutAngleLeft: item.angleLeft,
        cutAngleRight: item.angleRight,
        lossMm: round2(item.lossMm),
      }))
    const sumLength = bar.reduce((sum, item) => sum + item.length, 0)
    const kerfLossMm = bar.reduce((sum, item) => sum + item.lossMm, 0)
    const offcutMm = round2(Math.max(0, capacity - usedOf(bar)))
    return {
      barIndex: index + 1,
      stockLength,
      trimMm,
      kerfLossMm: round2(kerfLossMm),
      offcutMm,
      waste: round2(stockLength - sumLength),
      isReusableOffcut: allowance > 0 && offcutMm >= allowance - tolerance - EPS,
      cuts,
    }
  })

  // Hiệu suất chỉ tính hao hụt thật: đoạn dư đạt mong muốn là đầu mẩu chủ xưởng giữ lại, không phải hao
  const totalWaste = cuttingPatterns.reduce(
    (sum, bar) => sum + (bar.isReusableOffcut ? bar.waste - bar.offcutMm : bar.waste),
    0,
  )
  const totalStock = cuttingPatterns.length * stockLength

  return {
    totalStockBars: cuttingPatterns.length,
    wastePercentage: totalStock > 0 ? round2((totalWaste / totalStock) * 100) : 0,
    cuttingPatterns,
  }
}
