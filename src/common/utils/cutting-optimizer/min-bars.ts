/**
 * TẦNG 1 - LUẬT THÉP: ít cây nguyên nhất, không khui cây mới khi cây dở còn nhét vừa.
 * Kết quả là baseline của Option 1 và là TRẦN số cây của Option 2.
 */
import { EPS } from './constants'
import { findFullestSubset, takeItems } from './subset-sum'
import { Item } from './types'

/** Best Fit Decreasing: mỗi thanh vào cây còn trống ít nhất mà vẫn chứa được */
export function bestFitPack(sortedDesc: Item[], capacity: number): Item[][] {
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
 * Lấy cách ÍT CÂY hơn trong 2 cách: mỗi cây chọn tổ hợp lấp kín nhất (quy hoạch động) | Best Fit Decreasing.
 * Bằng nhau thì ưu tiên cách lấp kín từng cây. Mọi thanh phải vừa `capacity` (đã kiểm tra trước).
 */
export function packMinimumWaste(sortedDesc: Item[], capacity: number): Item[][] {
  if (sortedDesc.length === 0) return []
  const rest = [...sortedDesc]
  const filled: Item[][] = []
  while (rest.length > 0) {
    const chosen = findFullestSubset(rest, capacity)
    filled.push(takeItems(rest, chosen ?? [0]))
  }
  const baseline = bestFitPack(sortedDesc, capacity)
  return baseline.length < filled.length ? baseline : filled
}
