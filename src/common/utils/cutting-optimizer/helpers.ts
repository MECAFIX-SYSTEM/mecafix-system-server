/**
 * Hàm nhỏ dùng chung. Hao lưỡi cưa (endLoss) và quy ước "đoạn dư đạt phôi" (isReusable) nằm ở đây
 * để mọi nơi dùng đúng MỘT định nghĩa.
 */

import { Item } from './types'
import { ANGLE_45_EXTRA_LOSS_MM, EPS } from './constants'

export const round2 = (n: number) => Math.round(n * 100) / 100

export const sumSize = (bar: Item[]) => bar.reduce((sum, item) => sum + item.size, 0)

export const offcutOf = (bar: Item[], capacity: number) => Math.max(0, capacity - sumSize(bar))

/** Hao lưỡi cưa của 1 đầu cắt: 90° hao kerf, 45° hao kerf + 1,2 */
export function endLoss(angle: number, kerfMm: number): number {
  return kerfMm + (angle === 90 ? 0 : ANGLE_45_EXTRA_LOSS_MM)
}

/** Đoạn dư có đạt mức phôi cất kho không. So sánh chặt, không dung sai */
export const isReusable = (offcut: number, allowance: number) => allowance > 0 && offcut >= allowance - EPS

/** So sánh theo thứ tự ưu tiên (lexicographic): true nếu bên trái tốt hơn. Mỗi phần tử: [a, b, caoHơnLàTốt] */
export function lexBetter(priorities: [number, number, boolean][]): boolean {
  for (const [a, b, higherIsBetter] of priorities) {
    if (Math.abs(a - b) <= EPS) continue
    return higherIsBetter ? a > b : a < b
  }
  return false
}
