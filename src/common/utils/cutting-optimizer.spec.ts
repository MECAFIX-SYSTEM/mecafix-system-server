import { optimizeCutting } from './cutting-optimizer'

describe('optimizeCutting wastePercentage', () => {
  it('calculates the percentage from final offcut, including reusable offcuts', () => {
    const result = optimizeCutting([{ length: 5000, pieceLabel: 'piece', cutAngleLeft: 90, cutAngleRight: 90 }], 5800, {
      kerfMm: 3,
      allowanceMm: 700,
    })

    expect(result.cuttingPatterns[0].offcutMm).toBe(794)
    expect(result.cuttingPatterns[0].isReusableOffcut).toBe(true)
    expect(result.wastePercentage).toBe(13.69)
  })

  it('changes the percentage when saw loss changes the final offcut', () => {
    const pieces = [{ length: 5000, pieceLabel: 'piece', cutAngleLeft: 90, cutAngleRight: 90 }]
    const standardKerf = optimizeCutting(pieces, 5800, { kerfMm: 3 })
    const widerKerf = optimizeCutting(pieces, 5800, { kerfMm: 10 })

    expect(standardKerf.cuttingPatterns[0].offcutMm).toBe(794)
    expect(standardKerf.wastePercentage).toBe(13.69)
    expect(widerKerf.cuttingPatterns[0].offcutMm).toBe(780)
    expect(widerKerf.wastePercentage).toBe(13.45)
  })

  it('keeps minimum-bar behavior by default and can prioritize reusable offcuts when selected', () => {
    const pieces = Array.from({ length: 4 }, (_, index) => ({
      length: 244,
      pieceLabel: `piece-${index + 1}`,
      cutAngleLeft: 90,
      cutAngleRight: 90,
    }))

    const minimumBars = optimizeCutting(pieces, 1000, {
      kerfMm: 3,
      allowanceMm: 500,
      strategy: 'MIN_STOCK_BARS',
    })
    const minimumScrap = optimizeCutting(pieces, 1000, {
      kerfMm: 3,
      allowanceMm: 500,
      strategy: 'MIN_SCRAP',
    })
    const reusableOffcuts = optimizeCutting(pieces, 1000, {
      kerfMm: 3,
      allowanceMm: 500,
      strategy: 'PRIORITIZE_REUSABLE_OFFCUTS',
    })

    expect(minimumBars.totalStockBars).toBe(1)
    expect(minimumBars.cuttingPatterns.filter((bar) => bar.isReusableOffcut)).toHaveLength(0)
    expect(minimumScrap.totalStockBars).toBe(1)
    expect(reusableOffcuts.totalStockBars).toBe(2)
    expect(reusableOffcuts.cuttingPatterns.filter((bar) => bar.isReusableOffcut)).toHaveLength(2)
  })
})
