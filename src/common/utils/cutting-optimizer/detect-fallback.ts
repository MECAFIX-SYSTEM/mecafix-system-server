import { CuttingOptimizationStrategy, Option2Failure } from './types'

interface StoredBar {
  isReusableOffcut?: boolean
  stockLength?: number
  trimMm?: number
}

/**
 * Suy ra lý do Option 2 không chạy được từ sơ đồ ĐÃ LƯU trong DB (CutListPlan), không cần thêm cột.
 * Không chạy được = chọn Option 2 + có nhập số dư + không bar nào là phôi.
 * Phân biệt lý do: số dư >= chiều dài khả dụng (stockLength - trimMm) thì là ALLOWANCE_TOO_LARGE.
 */
export function detectOption2Failure(
  strategy: CuttingOptimizationStrategy,
  allowanceMm: number,
  cuttingPatterns: StoredBar[],
): Option2Failure | null {
  if (strategy !== 'PRIORITIZE_REUSABLE_OFFCUTS' || allowanceMm <= 0 || cuttingPatterns.length === 0) return null
  if (cuttingPatterns.some((bar) => bar.isReusableOffcut)) return null

  const first = cuttingPatterns[0]
  const capacity = (first.stockLength ?? Number.POSITIVE_INFINITY) - (first.trimMm ?? 0)
  return allowanceMm >= capacity ? 'ALLOWANCE_TOO_LARGE' : 'NO_REUSABLE_OFFCUT'
}

/** Giữ lại cho nơi đang dùng: đã fallback hay chưa */
export function detectFallback(
  strategy: CuttingOptimizationStrategy,
  allowanceMm: number,
  cuttingPatterns: { isReusableOffcut?: boolean }[],
): boolean {
  return detectOption2Failure(strategy, allowanceMm, cuttingPatterns) !== null
}
