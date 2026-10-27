/** Dựng kết quả (sơ đồ từng cây + % hao hụt) từ các cây đã xếp */

import { isReusable, offcutOf, round2, sumSize } from './helpers'
import { CuttingBar, CuttingCut, Item, OptimizeResult } from './types'

interface BuildArgs {
  bars: Item[][]
  stockLength: number
  /** Chiều dài khả dụng = stockLength - trimMm */
  capacity: number
  trimMm: number
  /** Số dư mong muốn. 0 = Option 1 (mọi đoạn dư là hao phí) */
  allowance: number
}

export function buildResult({ bars: rawBars, stockLength, capacity, trimMm, allowance }: BuildArgs): OptimizeResult {
  // Cây lấp đầy nhất lên đầu (barIndex = 1)
  const bars = [...rawBars].sort((a, b) => sumSize(b) - sumSize(a))

  const cuttingPatterns: CuttingBar[] = bars.map((bar, index) => {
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
