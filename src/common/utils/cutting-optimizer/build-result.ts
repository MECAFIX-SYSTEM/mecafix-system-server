/** Dựng kết quả trả về (sơ đồ từng cây, % hao hụt) từ các cây đã xếp */

import { isReusable, offcutOf, round2, sumSize } from './helpers'
import { CuttingBar, CuttingCut, Item, Option2Failure, OptimizeResult } from './types'

interface BuildArgs {
  bars: Item[][]
  stockLength: number
  capacity: number
  trimMm: number
  allowance: number
  /** true khi đang dùng kết quả Option 2 (có phôi). Option 1 / fallback = false */
  reusableMode: boolean
  /** Lý do Option 2 không chạy được (đã fallback về Option 1). null nếu không fallback */
  option2Failure: Option2Failure | null
}

/** Thông báo cho chủ xưởng, nói rõ vì sao Option 2 không chạy được và cách xử lý */
function buildFailureNotice(
  failure: Option2Failure,
  allowance: number,
  capacity: number,
  barCount: number,
  maxOffcut: number,
): string {
  if (failure === 'ALLOWANCE_TOO_LARGE') {
    return (
      `Số dư mong muốn (${round2(allowance)}mm) lớn hơn hoặc bằng chiều dài khả dụng của cây (${round2(capacity)}mm) ` +
      'nên Option 2 không áp dụng được. Hệ thống dùng Option 1.'
    )
  }
  const hint =
    maxOffcut > 0
      ? ` Muốn dùng Option 2, hãy hạ số dư mong muốn xuống không quá ${round2(maxOffcut)}mm.`
      : ' Các cây đều cắt khít, không còn đoạn dư nào để giữ.'
  return (
    `Với số cây tối thiểu (${barCount} cây), không có đoạn dư nào đạt ${round2(allowance)}mm ` +
    `nên Option 2 không áp dụng được. Hệ thống dùng Option 1.${hint}`
  )
}

export function buildResult(args: BuildArgs): OptimizeResult {
  const { stockLength, capacity, trimMm, allowance, reusableMode, option2Failure } = args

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
  const maxOffcut = cuttingPatterns.reduce((max, bar) => Math.max(max, bar.offcutMm), 0)

  return {
    totalStockBars: cuttingPatterns.length,
    wastePercentage: totalStock > 0 ? round2((scrapOffcut / totalStock) * 100) : 0,
    cuttingPatterns,
    fellBackToMinBars: option2Failure !== null,
    option2Failure,
    notice: option2Failure
      ? buildFailureNotice(option2Failure, allowance, capacity, cuttingPatterns.length, maxOffcut)
      : null,
    reusableOffcutTotalMm: round2(reusableTotal),
  }
}
