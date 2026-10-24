import { optimizeCutting } from './cutting-optimizer'

describe('optimizeCutting wastePercentage', () => {
  it('counts every offcut for MIN_STOCK_BARS, including reusable-length offcuts', () => {
    const result = optimizeCutting([{ length: 5000, pieceLabel: 'piece', cutAngleLeft: 90, cutAngleRight: 90 }], 5800, {
      kerfMm: 3,
      allowanceMm: 700,
    })

    expect(result.cuttingPatterns[0].offcutMm).toBe(794)
    expect(result.cuttingPatterns[0].isReusableOffcut).toBe(true)
    expect(result.wastePercentage).toBe(13.69)
  })

  it('excludes offcuts at or above the allowance for PRIORITIZE_REUSABLE_OFFCUTS', () => {
    const result = optimizeCutting([{ length: 5000, pieceLabel: 'piece', cutAngleLeft: 90, cutAngleRight: 90 }], 5800, {
      kerfMm: 3,
      allowanceMm: 700,
      strategy: 'PRIORITIZE_REUSABLE_OFFCUTS',
    })

    expect(result.cuttingPatterns[0].offcutMm).toBe(794)
    expect(result.cuttingPatterns[0].isReusableOffcut).toBe(true)
    expect(result.wastePercentage).toBe(0)
  })

  it('counts offcuts below the allowance for PRIORITIZE_REUSABLE_OFFCUTS', () => {
    const result = optimizeCutting([{ length: 5000, pieceLabel: 'piece', cutAngleLeft: 90, cutAngleRight: 90 }], 5800, {
      kerfMm: 3,
      allowanceMm: 800,
      strategy: 'PRIORITIZE_REUSABLE_OFFCUTS',
    })

    expect(result.cuttingPatterns[0].offcutMm).toBe(794)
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

  it('minimizes stock bars by default and can prioritize reusable offcuts when selected', () => {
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
    const reusableOffcuts = optimizeCutting(pieces, 1000, {
      kerfMm: 3,
      allowanceMm: 500,
      strategy: 'PRIORITIZE_REUSABLE_OFFCUTS',
    })

    expect(minimumBars.totalStockBars).toBe(1)
    expect(minimumBars.cuttingPatterns.filter((bar) => bar.isReusableOffcut)).toHaveLength(0)
    expect(reusableOffcuts.totalStockBars).toBe(2)
    expect(reusableOffcuts.cuttingPatterns.filter((bar) => bar.isReusableOffcut)).toHaveLength(2)
  })

  it('creates reusable offcuts above the desired minimum for the four-piece screenshot case', () => {
    const pieces = [
      { length: 2155, pieceLabel: 'D01-CĐ-1', cutAngleLeft: 45, cutAngleRight: 45 },
      { length: 2155, pieceLabel: 'D01-CĐ-2', cutAngleLeft: 45, cutAngleRight: 45 },
      { length: 560, pieceLabel: 'D01-CN-1', cutAngleLeft: 45, cutAngleRight: 45 },
      { length: 560, pieceLabel: 'D01-CN-2', cutAngleLeft: 45, cutAngleRight: 45 },
    ]

    const result = optimizeCutting(pieces, 5800, {
      kerfMm: 3,
      allowanceMm: 700,
      strategy: 'PRIORITIZE_REUSABLE_OFFCUTS',
    })

    expect(result.totalStockBars).toBe(2)
    expect(result.cuttingPatterns.every((bar) => bar.offcutMm >= 699.5)).toBe(true)
    expect(result.cuttingPatterns.every((bar) => bar.isReusableOffcut)).toBe(true)
  })

  it('uses the fewest bars when an all-reusable plan would need unnecessary extra bars', () => {
    const pieces = Array.from({ length: 4 }, (_, index) => ({
      length: 244,
      pieceLabel: `piece-${index + 1}`,
      cutAngleLeft: 90,
      cutAngleRight: 90,
    }))

    const result = optimizeCutting(pieces, 1100, {
      kerfMm: 3,
      allowanceMm: 100,
      strategy: 'PRIORITIZE_REUSABLE_OFFCUTS',
    })

    expect(result.totalStockBars).toBe(1)
    expect(result.cuttingPatterns[0].isReusableOffcut).toBe(true)
  })
})
