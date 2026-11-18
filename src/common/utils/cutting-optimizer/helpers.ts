/** Hàm nhỏ dùng chung. Hao lưỡi cưa (endLoss) và quy ước "đoạn dư là phôi" (isReusable) chỉ định nghĩa ở đây. */

import { Item } from './types'
import { ANGLE_45_EXTRA_LOSS_MM, EPS } from './constants'

//làm tròn 2 số thập phân khi xuất kết quả cho đẹp.
export const round2 = (n: number) => Math.round(n * 100) / 100
// cộng chỗ chiếm của mọi thanh trong 1 cây, để biết cây đã dùng bao nhiêu.
export const sumSize = (bar: Item[]) => bar.reduce((sum, item) => sum + item.size, 0)

// đoạn dư = sức chứa trừ phần đã dùng, không cho âm.
export const offcutOf = (bar: Item[], capacity: number) => Math.max(0, capacity - sumSize(bar))

/** Hao lưỡi cưa của 1 đầu cắt: 90° hao kerf, 45° hao kerf + 1,2 */
export function endLoss(angle: number, kerfMm: number): number {
  return kerfMm + (angle === 90 ? 0 : ANGLE_45_EXTRA_LOSS_MM)
}

/** Đoạn dư đạt số dư mong muốn thì là phôi giữ lại. allowance = 0 nghĩa là không dùng */
export const isReusable = (offcut: number, allowance: number) => allowance > 0 && offcut >= allowance - EPS
