/**
 * TẦNG 1 - LUẬT THÉP: ít cây nguyên nhất.
 * Kết quả là baseline của Option 1 (và Option 2, vì 2 option cùng sơ đồ).
 *
 * Quy trình:
 *   1. Chạy 2 cách nhanh (lấp kín từng cây bằng quy hoạch động | Best Fit Decreasing), lấy cách ít cây hơn.
 *   2. Tính cận dưới = ceil(tổng chiều dài chiếm chỗ / chiều dài cây). Nếu đã chạm cận dưới thì chắc chắn tối ưu.
 *   3. Chưa chạm cận dưới thì tìm kiếm chính xác (quay lui có cắt nhánh) xem có xếp được ít cây hơn không.
 *      Có giới hạn số nút MAX_SEARCH_NODES nên dự án lớn vẫn chạy nhanh (khi đó dùng kết quả ở bước 1).
 */
import { EPS, MAX_SEARCH_NODES } from './constants'
import { findFullestSubset, takeItems } from './subset-sum'
import { Item } from './types'

/** Best Fit Decreasing: mỗi thanh vào cây còn trống ít nhất mà vẫn chứa được */
// cách xếp tham lam nhanh. Mỗi thanh bỏ vào cây vừa khít nhất (còn trống ít nhất mà vẫn chứa được),
//  không có thì mở cây mới. Nhanh nhưng không đảm bảo ít nhất.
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

/** hỏi “có xếp được vào đúng k cây không?” bằng quay lui: thử đặt thanh vào cây, bí thì lùi lại thử cách khác.
 *  Hai mẹo bớt nhánh: các cây đang có cùng mức đã dùng chỉ thử một lần, và chỉ mở cây mới khi cần.
 *  Hết ngân sách số nút thì bỏ cuộc trả null. */
function searchExact(sortedDesc: Item[], capacity: number, k: number, budget: { nodes: number }): Item[][] | null {
  const n = sortedDesc.length
  const loads = Array.from({ length: k }, () => 0)
  const assign = Array.from({ length: n }, () => -1)

  const rec = (i: number, opened: number): boolean => {
    if (i === n) return true
    if (++budget.nodes > MAX_SEARCH_NODES) return false
    const size = sortedDesc[i].size
    const seen = new Set<number>() // cây có cùng mức đã dùng thì thử 1 lần (bỏ đối xứng)
    const limit = Math.min(opened, k - 1)
    for (let b = 0; b <= limit; b++) {
      if (loads[b] + size > capacity + EPS) continue
      const key = Math.round(loads[b] * 1000)
      if (seen.has(key)) continue
      seen.add(key)
      loads[b] += size
      assign[i] = b
      if (rec(i + 1, b === opened ? opened + 1 : opened)) return true
      loads[b] -= size
      assign[i] = -1
      if (budget.nodes > MAX_SEARCH_NODES) return false
    }
    return false
  }

  if (!rec(0, 0)) return null
  const bins = Array.from({ length: k }, (): Item[] => [])
  sortedDesc.forEach((item, i) => bins[assign[i]].push(item))
  return bins.filter((bin) => bin.length > 0)
}

/**
 * Xếp các thanh vào ÍT CÂY NHẤT có thể. Mọi thanh phải vừa `capacity` (đã kiểm tra trước).
 * Bằng số cây thì ưu tiên cách lấp kín từng cây.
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
  const best = baseline.length < filled.length ? baseline : filled

  // Cận dưới: không thể ít hơn tổng chiều dài chia chiều dài cây
  const total = sortedDesc.reduce((sum, item) => sum + item.size, 0)
  const lowerBound = Math.max(1, Math.ceil(total / capacity - EPS))
  if (best.length <= lowerBound) return best

  // Chưa chạm cận dưới: thử xếp vào ít cây hơn, từ cận dưới tăng dần (cái đầu tiên xếp được là ít nhất)
  const budget = { nodes: 0 }
  for (let k = lowerBound; k < best.length; k++) {
    const exact = searchExact(sortedDesc, capacity, k, budget)
    if (exact) return exact
    if (budget.nodes > MAX_SEARCH_NODES) break
  }
  return best
}
