/** Dựng kết quả trả về (sơ đồ từng cây, % hao hụt) từ các cây đã xếp */

import { FALLBACK_NOTICE } from './constants'
import { isReusable, offcutOf, round2, sumSize } from './helpers'
import { CuttingBar, CuttingCut, Item, OptimizeResult } from './types'

interface BuildArgs {
  bars: Item[][]
  stockLength: number
  capacity: number
  trimMm: number
  allowance: number
  /** true khi đang dùng kết quả Option 2 (có phôi). Option 1 / fallback = false */
  reusableMode: boolean
  fellBackToMinBars: boolean
}

export function buildResult(args: BuildArgs): OptimizeResult {
  const { stockLength, capacity, trimMm, allowance, reusableMode, fellBackToMinBars } = args

  // Cây lấp đầy nhất lên đầu (barIndex = 1)
  const bars = [...args.bars].sort((a, b) => sumSize(b) - sumSize(a))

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
    const kerfLossMm = bar.reduce((sum, item) => sum + item.lossMm, 0)
    const rawOffcut = offcutOf(bar, capacity)
    return {
      barIndex: index + 1,
      stockLength,
      trimMm,
      kerfLossMm: round2(kerfLossMm),
      offcutMm: round2(rawOffcut),
      waste: round2(stockLength - sumLength),
      isReusableOffcut: reusableMode && isReusable(rawOffcut, allowance),
      cuts,
    }
  })

  // Phôi cất kho là tài sản, không phải hao hụt. Option 1 không có phôi nên mọi offcut đều là rác
  const scrapOffcut = cuttingPatterns.reduce((sum, bar) => sum + (bar.isReusableOffcut ? 0 : bar.offcutMm), 0)
  const reusableTotal = cuttingPatterns.reduce((sum, bar) => sum + (bar.isReusableOffcut ? bar.offcutMm : 0), 0)
  const totalStock = cuttingPatterns.length * stockLength

  return {
    totalStockBars: cuttingPatterns.length,
    wastePercentage: totalStock > 0 ? round2((scrapOffcut / totalStock) * 100) : 0,
    cuttingPatterns,
    fellBackToMinBars,
    notice: fellBackToMinBars ? FALLBACK_NOTICE : null,
    reusableOffcutTotalMm: round2(reusableTotal),
  }
}
