/**
 * Quy hoạch động tổng tập con (độ phân giải 1mm, làm tròn LÊN nên không bao giờ vượt thực tế).
 * Dùng để chọn tổ hợp thanh lấp kín 1 cây nhất.
 */
import { EPS } from './constants'
import { Item } from './types'

/** reach[s] = chỉ số thanh cuối dùng để đạt tổng s (-1: không đạt, -2: gốc s = 0) */
function buildReach(items: Item[], maxSum: number) {
  const maxS = Math.max(0, Math.floor(maxSum + EPS))
  const sizes = items.map((item) => Math.ceil(item.size - EPS))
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

/** Tổ hợp có tổng chiếm chỗ LỚN NHẤT mà không vượt `maxSum`. Trả null nếu không thanh nào vừa */
export function findFullestSubset(items: Item[], maxSum: number): number[] | null {
  const { reach, sizes, maxS } = buildReach(items, maxSum)
  for (let s = maxS; s >= 1; s--) {
    if (reach[s] !== -1) return reconstruct(reach, sizes, s)
  }
  return null
}

/** Lấy các thanh theo chỉ số ra khỏi danh sách còn lại (sửa trực tiếp `remaining`), trả về các thanh đã lấy */
export function takeItems(remaining: Item[], indexes: number[]): Item[] {
  const set = new Set(indexes)
  const taken = remaining.filter((_, i) => set.has(i))
  for (let i = remaining.length - 1; i >= 0; i--) if (set.has(i)) remaining.splice(i, 1)
  return taken
}
