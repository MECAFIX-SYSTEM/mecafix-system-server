/**
 * TẦNG 2b + 3 - OPTION 2 (PRIORITIZE_REUSABLE_OFFCUTS, gom phôi).
 * Số cây KHÔNG BAO GIỜ vượt Option 1. Không ra được phôi nào thì trả null để nơi gọi fallback về Option 1.
 */
import { EPS } from './constants'
import { isReusable, lexBetter, offcutOf } from './helpers'
import { packMinimumWaste } from './min-bars'
import { findFullestSubset, takeItems } from './subset-sum'
import { Item } from './types'

interface ReusableScore {
  bars: number
  /** Tổng chiều dài phôi cất kho */
  reusableTotal: number
  /** Số khúc phôi */
  reusableBars: number
  /** Đoạn dư dài nhất */
  maxOffcut: number
}

function reusableScore(bars: Item[][], capacity: number, allowance: number): ReusableScore {
  let reusableTotal = 0
  let reusableBars = 0
  let maxOffcut = 0
  for (const bar of bars) {
    const offcut = offcutOf(bar, capacity)
    maxOffcut = Math.max(maxOffcut, offcut)
    if (isReusable(offcut, allowance)) {
      reusableBars++
      reusableTotal += offcut
    }
  }
  return { bars: bars.length, reusableTotal, reusableBars, maxOffcut }
}

/** Ít cây trước (luật thép), rồi nhiều phôi nhất (= ít rác nhất), rồi khúc phôi dài nhất */
const reusableBetter = (a: ReusableScore, b: ReusableScore) =>
  lexBetter([
    [a.bars, b.bars, false],
    [a.reusableTotal, b.reusableTotal, true],
    [a.maxOffcut, b.maxOffcut, true],
  ])

/** Xếp `items` vào TỐI ĐA `maxBins` cây dung lượng `cap`. Không xếp được thì null */
function packIntoAtMost(items: Item[], cap: number, maxBins: number): Item[][] | null {
  if (items.length === 0) return []
  if (items.some((item) => item.size > cap + EPS)) return null
  const packed = packMinimumWaste(items, cap)
  return packed.length <= maxBins ? packed : null
}

/**
 * Sinh các phương án có số cây <= `option1.length`.
 * "Băm nát vài cây để giải cứu cây khác": với mỗi R (số cây dành cho phôi, 1..minBars):
 *   - (minBars - R) cây HY SINH: mỗi cây lấy tổ hợp lấp kín nhất (rác ít nhất),
 *   - các thanh còn lại phải nhét vừa R cây, mỗi cây chỉ được dùng tối đa (capacity - allowance),
 *     nhờ đó đoạn dư của chúng chắc chắn >= allowance.
 * Chính Option 1 cũng là 1 ứng viên (có thể tự nó đã có đoạn dư đủ dài).
 */
function buildCandidates(sortedDesc: Item[], capacity: number, allowance: number, option1: Item[][]): Item[][][] {
  const minBars = option1.length
  const candidates: Item[][][] = [option1]
  const reusableCap = capacity - allowance
  if (reusableCap <= EPS) return candidates

  for (let r = 1; r <= minBars; r++) {
    const rest = [...sortedDesc]
    const sacrificed: Item[][] = []
    for (let i = 0; i < minBars - r && rest.length > 0; i++) {
      const chosen = findFullestSubset(rest, capacity)
      if (!chosen || chosen.length === 0) break
      sacrificed.push(takeItems(rest, chosen))
    }
    const packed = packIntoAtMost(rest, reusableCap, r)
    if (!packed) continue
    const layout = [...sacrificed, ...packed]
    if (layout.length <= minBars) candidates.push(layout)
  }
  return candidates
}

/** Phương án Option 2 tốt nhất, hoặc null nếu không có khúc phôi nào (=> fallback Option 1) */
export function pickReusableLayout(
  sortedDesc: Item[],
  capacity: number,
  allowance: number,
  option1: Item[][],
): Item[][] | null {
  if (allowance >= capacity) return null

  const maxBars = option1.length
  let best = option1
  let bestScore = reusableScore(option1, capacity, allowance)
  for (const candidate of buildCandidates(sortedDesc, capacity, allowance, option1)) {
    if (candidate.length > maxBars) continue // khóa trần cứng: không bao giờ nhiều cây hơn Option 1
    const score = reusableScore(candidate, capacity, allowance)
    if (reusableBetter(score, bestScore)) {
      best = candidate
      bestScore = score
    }
  }
  return bestScore.reusableBars > 0 ? best : null
}
