/**
 * Xếp thanh vào các cây có chiều dài khả dụng KHÁC NHAU (mỗi cây méo một kiểu).
 * Chỉ dùng khi các cây đã kiểm tra có số méo khác nhau. Trả null nếu không xếp hết.
 */
import { EPS } from './constants'
import { findFullestSubset, takeItems } from './subset-sum'
import { Item } from './types'

/** Cây khả dụng lớn nhất trước, mỗi cây lấp kín nhất có thể */
function fullestFirst(sortedDesc: Item[], caps: number[]): Item[][] | null {
  const bars = caps.map((): Item[] => [])
  const rest = [...sortedDesc]
  const order = caps.map((_, k) => k).sort((a, b) => caps[b] - caps[a] || a - b)
  for (const k of order) {
    if (rest.length === 0) break
    const chosen = findFullestSubset(rest, caps[k])
    if (chosen) bars[k] = takeItems(rest, chosen)
  }
  return rest.length === 0 ? bars : null
}

/** Best Fit Decreasing trên các cây có sẵn */
function bestFitFixed(sortedDesc: Item[], caps: number[]): Item[][] | null {
  const bars = caps.map((): Item[] => [])
  const used = caps.map(() => 0)
  for (const item of sortedDesc) {
    let target = -1
    for (let k = 0; k < caps.length; k++) {
      if (used[k] + item.size > caps[k] + EPS) continue
      if (target < 0 || caps[k] - used[k] < caps[target] - used[target]) target = k
    }
    if (target < 0) return null
    bars[target].push(item)
    used[target] += item.size
  }
  return bars
}

/** Kết quả thẳng hàng với `caps`: bars[k] là các thanh cắt từ cây vật lý số k + 1 (có thể rỗng) */
export function packIntoFixedBars(sortedDesc: Item[], caps: number[]): Item[][] | null {
  return fullestFirst(sortedDesc, caps) ?? bestFitFixed(sortedDesc, caps)
}
