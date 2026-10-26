import { CuttingOptimizationStrategy } from './types'

/**
 * Suy ra "đã fallback" từ sơ đồ ĐÃ LƯU trong DB (CutListPlan), không cần thêm cột.
 * Fallback = chọn Option 2 + có nhập số dư + không bar nào là phôi.
 */
export function detectFallback(
  strategy: CuttingOptimizationStrategy,
  allowanceMm: number,
  cuttingPatterns: { isReusableOffcut?: boolean }[],
): boolean {
  return (
    strategy === 'PRIORITIZE_REUSABLE_OFFCUTS' &&
    allowanceMm > 0 &&
    cuttingPatterns.length > 0 &&
    !cuttingPatterns.some((bar) => bar.isReusableOffcut)
  )
}
