/**
 * Quy hoạch động tổng tập con (độ phân giải 1mm, làm tròn LÊN nên không bao giờ vượt thực tế).
 * Dùng để chọn tổ hợp thanh lấp kín 1 cây nhất.
 */
import { EPS } from './constants'
import { Item } from './types'

// giúp “nhặt thanh cho đầy một cây”

// Mục đích của cả file: chọn ra một nhóm thanh sao cho nhét vào 1 cây thì gần đầy nhất, ít phí nhất.

/** reach[s] = chỉ số thanh cuối dùng để đạt tổng s (-1: không đạt, -2: gốc s = 0) */
// Mục đích: biết cách ghép nào khả thi, không cần thử mò từng tổ hợp.
// lập bảng “tổng nào đạt được”, chia theo từng mm. Đi từng thanh, tổng nào đã đạt thì cộng thêm thanh này cũng đạt.
//  Duyệt từ lớn xuống nhỏ để mỗi thanh chỉ
// dùng một lần. Làm tròn lên để không bao giờ báo vừa mà thực tế vượt. Bảng còn ghi thanh cuối cùng tạo ra tổng đó để truy ngược.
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
// từ tổng đã chọn, xem thanh cuối, trừ nó đi, lặp đến 0 là ra cả nhóm thanh.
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
// rút nhóm đã chọn ra khỏi danh sách còn lại để lượt sau lấp cây kế tiếp.
export function takeItems(remaining: Item[], indexes: number[]): Item[] {
  const set = new Set(indexes)
  const taken = remaining.filter((_, i) => set.has(i))
  for (let i = remaining.length - 1; i >= 0; i--) if (set.has(i)) remaining.splice(i, 1)
  return taken
}
