/**
 * cutting-optimizer.ts - THUẬT TOÁN TỐI ƯU CẮT NHÔM (hàm thuần, không đụng DB)
 *
 * Gom TẤT CẢ thanh cần cắt của 1 loại cây nhôm. Trước hết CỘNG HAO LƯỠI CƯA vào từng thanh
 * (chiếm chỗ = length + hao 2 đầu), sau đó mới tính tổ hợp trên cây nguyên (VD 5800mm).
 * Đoạn dư của 1 cây = chiều dài khả dụng - tổng chiếm chỗ các thanh trên cây đó.
 *
 * Chiến lược chọn sơ đồ:
 *   MIN_STOCK_BARS: ít cây trước, sau đó giảm đoạn dư lớn nhất giữa các cây.
 *   PRIORITIZE_REUSABLE_OFFCUTS: ưu tiên phương án có tỷ lệ cây dư đạt allowance cao, rồi chọn ít cây hơn.
 * PRIORITIZE_REUSABLE_OFFCUTS thử thêm phương án dùng tối đa 3 cây trên baseline.
 * "Bằng allowance" so sánh ở mức 1mm (xem EQUAL_TOLERANCE_MM).
 *
 * allowanceMm = 0 thì chỉ có bước 1.
 *
 * Quy ước kích thước:
 *   - Chiều dài khả dụng 1 cây   = stockLength - trimMm (phần méo đã bỏ)
 *   - Hao lưỡi cưa mỗi đầu       = kerfMm (cắt 90°), kerfMm + 1,2mm (cắt 45°)
 *   - waste (của 1 cây)          = trimMm + kerfLossMm + offcutMm
 *
 * TỈ LỆ ĐOẠN DƯ (wastePercentage):
 *   MIN_STOCK_BARS: tử số = tổng offcutMm của mọi cây.
 *   PRIORITIZE_REUSABLE_OFFCUTS: chỉ cộng offcutMm nhỏ hơn allowanceMm.
 *   mẫu số = tổng số cây lấy ra x chiều dài cây tiêu chuẩn
 *   tỉ lệ  = tử số / mẫu số x 100
 * Hao lưỡi cưa không nằm trong tử số.
 *
 * Thứ tự cây trong kết quả: cây lấp đầy nhất lên đầu (barIndex = 1).
 */
import { BadRequestException } from '@nestjs/common'

/** Bề dày lưỡi cưa mặc định (mm) */
export const DEFAULT_KERF_MM = 3
/** Hao thêm cho mỗi đầu cắt vát 45° (mm): đầu 45° hao kerf + 1,2 */
export const ANGLE_45_EXTRA_LOSS_MM = 1.2
/**
 * Sai số khi so "dư BẰNG mong muốn" (mm). 0,5 nghĩa là làm tròn đến 1mm: dư 699,5 đến 700,5 đều coi là 700.
 * Cần khoảng này vì hao lưỡi cưa có số lẻ (đầu 45° hao 4,2mm) nên tổng hiếm khi ra đúng 700,000.
 */
export const EQUAL_TOLERANCE_MM = 0.5

const EPS = 1e-6
/** Số lần tối đa thử tổ hợp "bằng mong muốn" bị loại vì làm tăng số cây */
const MAX_EXACT_FAILURES = 10
const MAX_IMPROVE_PASSES = 500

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
  /** Thứ tự ưu tiên khi chọn sơ đồ cắt. Mặc định MIN_STOCK_BARS */
  strategy?: CuttingOptimizationStrategy
}

export type CuttingOptimizationStrategy = 'MIN_STOCK_BARS' | 'PRIORITIZE_REUSABLE_OFFCUTS'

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

const sumSize = (bar: Item[]) => bar.reduce((sum, item) => sum + item.size, 0)

// ===========================================================================
// Quy hoạch động tổng tập con
// ===========================================================================

/**
 * Bảng tổng tập con theo đơn vị 1/scale mm (làm tròn LÊN nên không bao giờ vượt thực tế).
 * reach[s] = chỉ số thanh cuối cùng dùng để đạt tổng s (-1: không đạt được, -2: gốc s = 0).
 * Thanh xử lý theo thứ tự đưa vào (đã sắp giảm dần) nên khi nhiều tổ hợp cùng tổng sẽ ưu tiên thanh dài trước.
 */
function buildReach(items: Item[], maxSum: number, scale: number) {
  const maxS = Math.max(0, Math.floor(maxSum * scale + EPS))
  const sizes = items.map((item) => Math.ceil(item.size * scale - EPS))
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

/** Tổ hợp có tổng chiếm chỗ LỚN NHẤT mà không vượt `maxSum` (cắt kín cây nhất, dư ít nhất). Độ phân giải 1mm. */
function findFullestSubset(items: Item[], maxSum: number): number[] | null {
  const { reach, sizes, maxS } = buildReach(items, maxSum, 1)
  for (let s = maxS; s >= 1; s--) {
    if (reach[s] !== -1) return reconstruct(reach, sizes, s)
  }
  return null
}

/** Tổ hợp có tổng chiếm chỗ BẰNG `target` (sai số `tolerance`), chọn tổng sát target nhất. Độ phân giải 0,1mm. */
function findExactSubset(items: Item[], target: number, tolerance: number): number[] | null {
  if (target <= 0 || items.length === 0) return null
  const scale = 10
  const { reach, sizes, maxS } = buildReach(items, target + tolerance, scale)
  const t = Math.round(target * scale)
  const maxDelta = Math.ceil(tolerance * scale - EPS)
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

// ===========================================================================
// Bước 1: ít cây nhất, mỗi cây lấp kín nhất
// ===========================================================================

/** Best Fit Decreasing: mỗi thanh vào cây còn trống ít nhất mà vẫn chứa được */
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
 * Cắt hao phí thấp nhất: lấy cách ít cây hơn trong 2 cách
 *   - mỗi cây chọn tổ hợp lấp kín nhất (quy hoạch động)
 *   - Best Fit Decreasing
 * Bằng số cây thì ưu tiên cách lấp kín từng cây.
 */
function packMinimumWaste(sortedDesc: Item[], capacity: number): Item[][] {
  if (sortedDesc.length === 0) return []
  const rest = [...sortedDesc]
  const filled: Item[][] = []
  while (rest.length > 0) {
    const chosen = findFullestSubset(rest, capacity)
    // Không bao giờ null vì mọi thanh đều vừa 1 cây, phòng hờ để không lặp vô hạn
    filled.push(takeItems(rest, chosen ?? [0]))
  }
  const baseline = bestFitPack(sortedDesc, capacity)
  return baseline.length < filled.length ? baseline : filled
}

// ===========================================================================
// Bước 2: dồn số dư mong muốn, không tăng số cây
// ===========================================================================

/**
 * Cải thiện cục bộ giữa 2 cây theo đúng thứ tự ưu tiên của strategy.
 */
function improve(
  initial: Item[][],
  capacity: number,
  allowance: number,
  tolerance: number,
  strategy: CuttingOptimizationStrategy,
): Item[][] {
  let bins = initial.map((items) => ({ items: [...items], used: sumSize(items) }))

  const pairScore = (x: Bin, y: Bin) =>
    scoreBars(
      [x.items, y.items].filter((items) => items.length > 0),
      capacity,
      0,
      allowance,
      tolerance,
    )
  const isBetter = (before: Score, after: Score) => isBetterScore(after, before, strategy)

  type Bin = (typeof bins)[number]
  const tryPair = (x: Bin, y: Bin): boolean => {
    const before = pairScore(x, y)

    for (const [from, to] of [
      [x, y],
      [y, x],
    ] as [Bin, Bin][]) {
      for (let i = 0; i < from.items.length; i++) {
        const item = from.items[i]
        if (to.used + item.size > capacity + EPS) continue
        const after = pairScore(
          { items: from.items.filter((_, index) => index !== i), used: from.used - item.size },
          { items: [...to.items, item], used: to.used + item.size },
        )
        if (!isBetter(before, after)) continue
        from.items.splice(i, 1)
        from.used -= item.size
        to.items.push(item)
        to.used += item.size
        return true
      }
    }

    for (let i = 0; i < x.items.length; i++) {
      for (let j = 0; j < y.items.length; j++) {
        const a = x.items[i]
        const b = y.items[j]
        if (Math.abs(a.size - b.size) <= EPS) continue
        const newX = x.used - a.size + b.size
        const newY = y.used - b.size + a.size
        if (newX > capacity + EPS || newY > capacity + EPS) continue
        const after = pairScore(
          { items: x.items.map((item, index) => (index === i ? b : item)), used: newX },
          { items: y.items.map((item, index) => (index === j ? a : item)), used: newY },
        )
        if (isBetter(before, after)) {
          x.items[i] = b
          y.items[j] = a
          x.used = newX
          y.used = newY
          return true
        }
      }
    }
    return false
  }

  for (let pass = 0; pass < MAX_IMPROVE_PASSES; pass++) {
    let changed = false
    let removedBin = false
    outer: for (let a = 0; a < bins.length; a++) {
      for (let b = a + 1; b < bins.length; b++) {
        if (tryPair(bins[a], bins[b])) {
          changed = true
          if (bins.some((bin) => bin.items.length === 0)) {
            removedBin = true
            break outer
          }
        }
      }
    }
    if (removedBin) bins = bins.filter((bin) => bin.items.length > 0)
    if (!changed) break
  }
  return bins.map((bin) => bin.items)
}

/**
 * Dồn số dư mong muốn mà KHÔNG làm tăng số cây `maxBars`:
 * lặp tìm tổ hợp cho dư bằng mong muốn, chỉ nhận khi các thanh còn lại vẫn xếp được trong số cây còn lại.
 */
function packWithAllowance(
  sortedDesc: Item[],
  capacity: number,
  allowance: number,
  tolerance: number,
  maxBars: number,
): Item[][] | null {
  const exactBars: Item[][] = []
  let remaining = [...sortedDesc]
  let restBars: Item[][] = []
  const skipped = new Set<Item>()
  let failures = 0

  while (remaining.length > 0 && failures < MAX_EXACT_FAILURES) {
    const pool = remaining.filter((item) => !skipped.has(item))
    const found = findExactSubset(pool, capacity - allowance, tolerance)
    if (!found) break

    const chosen = found.map((i) => pool[i])
    const chosenSet = new Set(chosen)
    const rest = remaining.filter((item) => !chosenSet.has(item))
    const restPacked = packMinimumWaste(rest, capacity)

    if (exactBars.length + 1 + restPacked.length <= maxBars) {
      exactBars.push(chosen)
      remaining = rest
      restBars = restPacked
      skipped.clear()
    } else {
      // Tổ hợp này làm tăng số cây: bỏ thanh dài nhất của nó ra khỏi lần tìm kế để thử tổ hợp khác
      skipped.add(chosen.reduce((max, item) => (item.size > max.size ? item : max), chosen[0]))
      failures++
    }
  }

  if (exactBars.length === 0) return null
  const all = [...exactBars, ...(remaining.length > 0 ? restBars : [])]
  return all.length <= maxBars ? all : null
}

/** Đóng gói để mỗi cây chừa tối thiểu allowance làm đoạn dư có thể tái sử dụng. */
function packWithReusableOffcuts(
  sortedDesc: Item[],
  capacity: number,
  allowance: number,
  tolerance: number,
  maxBars: number,
): Item[][] | null {
  const usableCapacity = capacity - allowance + tolerance
  if (usableCapacity <= 0 || sortedDesc.some((item) => item.size > usableCapacity + EPS)) return null

  const bins: { items: Item[]; used: number }[] = []
  for (const item of sortedDesc) {
    let target: (typeof bins)[number] | undefined
    for (const bin of bins) {
      if (bin.used + item.size <= usableCapacity + EPS && (!target || bin.used > target.used)) target = bin
    }
    if (target) {
      target.items.push(item)
      target.used += item.size
    } else {
      bins.push({ items: [item], used: item.size })
      if (bins.length > maxBars) return null
    }
  }

  return bins.every((bin) => offcutOf(bin.items, capacity) >= allowance - tolerance - EPS)
    ? bins.map((bin) => bin.items)
    : null
}

// ===========================================================================
// Bước 2 (tiếp): sinh nhiều phương án và chấm điểm
// ===========================================================================

/** Số mức "cây đã kín" tối đa thử khóa khi tạo phương án kết hợp (C) */
const MAX_LOCK_VARIANTS = 6

const offcutOf = (bar: Item[], capacity: number) => Math.max(0, capacity - sumSize(bar))

interface Score {
  bars: number
  /** Vật liệu bỏ đi: trim + kerf + offcut dưới mức tái sử dụng */
  scrap: number
  /** Tỷ lệ cây có đoạn dư đạt mức tái sử dụng */
  reusableRatio: number
  /** Số đầu mẩu đạt mức tái sử dụng */
  reusableBars: number
  /** Số cây dư trong khoảng dung sai quanh mức mong muốn */
  exact: number
  /** Tổng chiều dài dư vượt mức allowance trên các cây tái sử dụng */
  reusableExcess: number
  /** Đoạn dư lớn nhất trên một cây */
  maxOffcut: number
  /** Tổng bình phương đoạn dư, dùng để chọn phương án cân bằng sau maxOffcut */
  offcutSquares: number
}

/** Chấm điểm scrap và offcut tái sử dụng để so sánh theo strategy đã chọn. */
function scoreBars(bars: Item[][], capacity: number, trimMm: number, allowance: number, tolerance: number): Score {
  let scrap = 0
  let reusableBars = 0
  let exact = 0
  let reusableExcess = 0
  let maxOffcut = 0
  let offcutSquares = 0
  for (const bar of bars) {
    const offcut = offcutOf(bar, capacity)
    const reusable = allowance > 0 && offcut >= allowance - tolerance - EPS
    const kerfLoss = bar.reduce((sum, item) => sum + item.lossMm, 0)
    scrap += trimMm + kerfLoss + (reusable ? 0 : offcut)
    maxOffcut = Math.max(maxOffcut, offcut)
    offcutSquares += offcut * offcut
    if (reusable) {
      reusableBars++
      reusableExcess += Math.max(0, offcut - allowance)
    }
    if (allowance > 0 && Math.abs(offcut - allowance) <= tolerance + EPS) exact++
  }
  return {
    bars: bars.length,
    scrap,
    reusableRatio: bars.length ? reusableBars / bars.length : 0,
    reusableBars,
    exact,
    reusableExcess,
    maxOffcut,
    offcutSquares,
  }
}

/**
 * Mỗi strategy dùng một thứ tự ưu tiên lexicographic riêng; scrap gồm trim, kerf và offcut không tái sử dụng.
 */
function isBetterScore(a: Score, b: Score, strategy: CuttingOptimizationStrategy): boolean {
  const compare = (left: number, right: number, higherIsBetter = false) => {
    if (Math.abs(left - right) <= EPS) return 0
    return (higherIsBetter ? left > right : left < right) ? -1 : 1
  }
  const priorities: [number, number, boolean][] =
    strategy === 'PRIORITIZE_REUSABLE_OFFCUTS'
      ? [
          [a.reusableRatio, b.reusableRatio, true],
          [a.bars, b.bars, false],
          [a.exact, b.exact, true],
          [a.reusableExcess, b.reusableExcess, false],
          [a.scrap, b.scrap, false],
          [a.reusableBars, b.reusableBars, true],
          [a.maxOffcut, b.maxOffcut, false],
          [a.offcutSquares, b.offcutSquares, false],
        ]
      : [
          [a.bars, b.bars, false],
          [a.maxOffcut, b.maxOffcut, false],
          [a.offcutSquares, b.offcutSquares, false],
          [a.scrap, b.scrap, false],
          [a.reusableBars, b.reusableBars, true],
          [a.exact, b.exact, true],
        ]

  for (const [left, right, higherIsBetter] of priorities) {
    const comparison = compare(left, right, higherIsBetter)
    if (comparison !== 0) return comparison < 0
  }
  return false
}

/**
 * Sinh phương án cắt kín nhất và các phương án tạo offcut đạt allowance.
 *   A  = cắt dư ít nhất (kết quả bước 1)
 *   B  = tìm tổ hợp dư đúng mong muốn trên TOÀN BỘ thanh
 *   C  = KẾT HỢP: giữ nguyên các cây đã kín của A (dư nhỏ), chỉ tìm tổ hợp theo mong muốn cho phần thanh còn lại.
 *        Thử nhiều mức "kín" (dư tăng dần) vì cây thật hiếm khi dư đúng 0.
 * Cho phép thử tối đa ba cây nhiều hơn baseline để strategy có thể chọn tái sử dụng offcut.
 */
function buildCandidates(
  sortedDesc: Item[],
  capacity: number,
  allowance: number,
  tolerance: number,
  base: Item[][],
  minBars: number,
): Item[][][] {
  const candidates: Item[][][] = [base]

  const maxCandidateBars = Math.min(sortedDesc.length, minBars + 3)
  const reusableCandidate = packWithReusableOffcuts(sortedDesc, capacity, allowance, tolerance, maxCandidateBars)
  if (reusableCandidate) candidates.push(reusableCandidate)

  for (let maxBars = minBars; maxBars <= maxCandidateBars; maxBars++) {
    const allowanceCandidate = packWithAllowance(sortedDesc, capacity, allowance, tolerance, maxBars)
    if (allowanceCandidate) candidates.push(allowanceCandidate)
  }

  const tightLevels = [
    ...new Set(
      base
        .map((bar) => Math.round(offcutOf(bar, capacity) * 10) / 10)
        .filter((offcut) => offcut < allowance - tolerance - EPS),
    ),
  ]
    .sort((a, b) => a - b)
    .slice(0, MAX_LOCK_VARIANTS)

  for (const level of tightLevels) {
    const locked = base.filter((bar) => offcutOf(bar, capacity) <= level + 0.05)
    const open = base.filter((bar) => offcutOf(bar, capacity) > level + 0.05)
    const room = minBars - locked.length
    if (open.length === 0 || room <= 0) continue
    const rest = open.flat().sort((a, b) => b.size - a.size)
    const packed = packWithAllowance(rest, capacity, allowance, tolerance, room)
    if (packed) candidates.push([...locked, ...packed])
  }
  return candidates
}

// ===========================================================================
// Hàm chính
// ===========================================================================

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
  const strategy = options.strategy ?? 'MIN_STOCK_BARS'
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
  const sortedDesc = [...items].sort((a, b) => b.size - a.size)

  // Baseline: phương án dùng ít cây nhất.
  const baseBars = packMinimumWaste(sortedDesc, capacity)
  const minBars = baseBars.length

  // So sánh baseline với các phương án gom offcut theo allowance.
  let bars = baseBars
  if (allowance > 0 && allowance < capacity) {
    let bestScore = scoreBars(bars, capacity, trimMm, allowance, tolerance)
    for (const candidate of buildCandidates(sortedDesc, capacity, allowance, tolerance, baseBars, minBars)) {
      // Mỗi phương án: giữ nguyên, hoặc dồn dư theo mong muốn, hoặc chỉ dồn dư về cây cuối
      for (const variant of [candidate, improve(candidate, capacity, allowance, tolerance, strategy)]) {
        const score = scoreBars(variant, capacity, trimMm, allowance, tolerance)
        if (isBetterScore(score, bestScore, strategy)) {
          bars = variant
          bestScore = score
        }
      }
    }
  } else {
    bars = improve(bars, capacity, 0, tolerance, strategy)
  }
  bars.sort((a, b) => sumSize(b) - sumSize(a))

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
    const offcutMm = round2(Math.max(0, capacity - sumSize(bar)))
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

  // Reusable offcuts are retained material, not waste, for the reusable-offcut strategy.
  const totalOffcut = cuttingPatterns.reduce(
    (sum, bar) =>
      sum +
      (strategy === 'PRIORITIZE_REUSABLE_OFFCUTS' && allowance > 0 && bar.offcutMm >= allowance ? 0 : bar.offcutMm),
    0,
  )
  const totalStock = cuttingPatterns.length * stockLength

  return {
    totalStockBars: cuttingPatterns.length,
    wastePercentage: totalStock > 0 ? round2((totalOffcut / totalStock) * 100) : 0,
    cuttingPatterns,
  }
}
