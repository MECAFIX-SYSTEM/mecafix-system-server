/**
 * TẦNG 2a - OPTION 1 (MIN_STOCK_BARS, vắt kiệt).
 * Không phụ thuộc allowance. Sau khi chốt số cây tối thiểu, dàn đều đoạn dư bằng cải thiện cục bộ giữa 2 cây
 * để không có khúc dài nào nằm lại (không có phôi cất kho).
 */
import { MAX_IMPROVE_PASSES, EPS } from './constants'
import { lexBetter, offcutOf, sumSize } from './helpers'
import { packMinimumWaste } from './min-bars'
import { Item } from './types'

interface LayoutScore {
  bars: number
  maxOffcut: number
  offcutSquares: number
}

function layoutScore(bars: Item[][], capacity: number): LayoutScore {
  let maxOffcut = 0
  let offcutSquares = 0
  for (const bar of bars) {
    const offcut = offcutOf(bar, capacity)
    maxOffcut = Math.max(maxOffcut, offcut)
    offcutSquares += offcut * offcut
  }
  return { bars: bars.length, maxOffcut, offcutSquares }
}

/** Ít cây, rồi đoạn dư lớn nhất nhỏ, rồi rác dàn đều */
const layoutBetter = (a: LayoutScore, b: LayoutScore) =>
  lexBetter([
    [a.bars, b.bars, false],
    [a.maxOffcut, b.maxOffcut, false],
    [a.offcutSquares, b.offcutSquares, false],
  ])

type Bin = { items: Item[]; used: number }

/** Dời 1 thanh hoặc đổi chỗ 2 thanh giữa 2 cây nếu tốt hơn. Số cây chỉ có thể giảm, không bao giờ tăng */
function improve(initial: Item[][], capacity: number): Item[][] {
  let bins: Bin[] = initial.map((items) => ({ items: [...items], used: sumSize(items) }))

  const pairScore = (x: Bin, y: Bin) =>
    layoutScore(
      [x.items, y.items].filter((items) => items.length > 0),
      capacity,
    )

  const tryMove = (x: Bin, y: Bin, before: LayoutScore): boolean => {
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
        if (!layoutBetter(after, before)) continue
        from.items.splice(i, 1)
        from.used -= item.size
        to.items.push(item)
        to.used += item.size
        return true
      }
    }
    return false
  }

  const trySwap = (x: Bin, y: Bin, before: LayoutScore): boolean => {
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
        if (layoutBetter(after, before)) {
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
        const before = pairScore(bins[a], bins[b])
        if (tryMove(bins[a], bins[b], before) || trySwap(bins[a], bins[b], before)) {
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

/** OPTION 1 hoàn chỉnh: ít cây nhất, rồi dàn đều đoạn dư */
export function packOption1(sortedDesc: Item[], capacity: number): Item[][] {
  return improve(packMinimumWaste(sortedDesc, capacity), capacity)
}
