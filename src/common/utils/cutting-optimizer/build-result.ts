/** Dựng kết quả (sơ đồ từng cây + % hao hụt) từ các cây đã xếp */

import { isReusable, offcutOf, round2, sumSize } from './helpers'
import { CuttingBar, CuttingCut, Item, OptimizeResult } from './types'

interface BuildArgs {
  bars: Item[][]
  stockLength: number
  /** Phần méo của từng cây, thẳng hàng với `bars` */
  trims: number[]
  /** Số dư mong muốn. 0 = Option 1 (mọi đoạn dư là hao phí) */
  allowance: number
  /**
   * true: sắp cây lấp đầy nhất lên đầu (các cây giống hệt nhau nên đánh số lại được).
   * false: giữ nguyên thứ tự, barIndex = số cây vật lý (khi mỗi cây méo khác nhau).
   */
  sortByFill: boolean
}

export function buildResult({ bars: rawBars, stockLength, trims, allowance, sortByFill }: BuildArgs): OptimizeResult {
  const paired = rawBars.map((bar, i) => ({ bar, trimMm: trims[i] ?? 0 }))
  if (sortByFill) paired.sort((a, b) => sumSize(b.bar) - sumSize(a.bar))

  // L?U ? (l?i 3): khi sortByFill=true (c?c c?y m?o gi?ng nhau), paired ?? s?p l?i theo ?? ??y,
  // n?n barIndex = th? t? c?t (1 = ??y nh?t), KH?NG ph?i c?y v?t l?.
  // Khi sortByFill=false (c?c c?y m?o kh?c nhau), th? t? gi? nguy?n n?n barIndex = c?y v?t l?.
  // ?? tra trimMm/tr?ng th?i QC ??ng c?y v?t l?, ??c t? barStates (BarInspection[]) thay v? cuttingPatterns.
  const cuttingPatterns: CuttingBar[] = paired.map(({ bar, trimMm }, index) => {
    const capacity = stockLength - trimMm
    const cuts = [...bar]
      .sort((a, b) => b.length - a.length)
      .map((item): CuttingCut => ({
        length: item.length,
        pieceLabel: item.piece.pieceLabel,
        cutAngleLeft: item.angleLeft,
        cutAngleRight: item.angleRight,
        lossMm: round2(item.lossMm),
      }))
    const sumLength = bar.reduce((sum, item) => sum + item.length, 0)
    const rawOffcut = offcutOf(bar, capacity)
    return {
      barIndex: index + 1,
      stockLength,
      trimMm,
      kerfLossMm: round2(bar.reduce((sum, item) => sum + item.lossMm, 0)),
      offcutMm: round2(rawOffcut),
      waste: round2(stockLength - sumLength),
      isReusableOffcut: isReusable(rawOffcut, allowance),
      cuts,
    }
  })

  // Hao phí = đoạn dư KHÔNG phải phôi (Option 1 không có phôi nên mọi đoạn dư đều là hao phí)
  const scrap = cuttingPatterns.reduce((sum, bar) => sum + (bar.isReusableOffcut ? 0 : bar.offcutMm), 0)
  const totalStock = cuttingPatterns.length * stockLength

  return {
    totalStockBars: cuttingPatterns.length,
    wastePercentage: totalStock > 0 ? round2((scrap / totalStock) * 100) : 0,
    cuttingPatterns,
  }
}
