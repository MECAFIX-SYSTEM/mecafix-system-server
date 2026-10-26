import { CutPieceInput, FALLBACK_NOTICE, detectFallback, optimizeCutting } from './index'

const piece = (length: number, label: string, angle = 90): CutPieceInput => ({
  length,
  pieceLabel: label,
  cutAngleLeft: angle,
  cutAngleRight: angle,
})

const OPT1 = 'MIN_STOCK_BARS' as const
const OPT2 = 'PRIORITIZE_REUSABLE_OFFCUTS' as const

describe('Option 1 (MIN_STOCK_BARS): vắt kiệt, không nhập số dư, không có phôi', () => {
  it('bỏ qua allowance: không bao giờ gắn cờ phôi, mọi offcut là rác', () => {
    const r = optimizeCutting([piece(5000, 'p')], 5800, { kerfMm: 3, allowanceMm: 700, strategy: OPT1 })
    expect(r.cuttingPatterns[0].offcutMm).toBe(794)
    expect(r.cuttingPatterns[0].isReusableOffcut).toBe(false)
    expect(r.wastePercentage).toBe(13.69)
    expect(r.reusableOffcutTotalMm).toBe(0)
    expect(r.fellBackToMinBars).toBe(false)
    expect(r.notice).toBeNull()
  })

  it('kết quả giống hệt nhau dù allowance là bao nhiêu', () => {
    const pieces = [piece(2994, 'a'), piece(2994, 'b'), piece(1994, 'c'), piece(1994, 'd')]
    const a = optimizeCutting(pieces, 6000, { kerfMm: 3, strategy: OPT1 })
    const b = optimizeCutting(pieces, 6000, { kerfMm: 3, allowanceMm: 1500, strategy: OPT1 })
    expect(b).toEqual(a)
  })

  it('đổi lưỡi cưa làm đổi đoạn dư và phần trăm hao hụt', () => {
    const pieces = [piece(5000, 'p')]
    const std = optimizeCutting(pieces, 5800, { kerfMm: 3 })
    const wide = optimizeCutting(pieces, 5800, { kerfMm: 10 })
    expect(std.cuttingPatterns[0].offcutMm).toBe(794)
    expect(std.wastePercentage).toBe(13.69)
    expect(wide.cuttingPatterns[0].offcutMm).toBe(780)
    expect(wide.wastePercentage).toBe(13.45)
  })

  it('luật thép: 4 thanh 244 xếp khít đúng 1 cây 1000', () => {
    const pieces = Array.from({ length: 4 }, (_, i) => piece(244, `p${i}`))
    const r = optimizeCutting(pieces, 1000, { kerfMm: 3 })
    expect(r.totalStockBars).toBe(1)
    expect(r.cuttingPatterns[0].offcutMm).toBe(0)
  })

  it('dàn đều đoạn dư, không để dồn thành 1 khúc dài', () => {
    const pieces = [piece(2994, 'a'), piece(2994, 'b'), piece(1994, 'c'), piece(1994, 'd')]
    const r = optimizeCutting(pieces, 6000, { kerfMm: 3, strategy: OPT1 })
    expect(r.totalStockBars).toBe(2)
    expect(r.cuttingPatterns.map((b) => b.offcutMm)).toEqual([1000, 1000])
  })
})

describe('Option 2 (PRIORITIZE_REUSABLE_OFFCUTS): gom phôi', () => {
  it('đoạn dư >= ngưỡng là phôi, không tính vào hao hụt', () => {
    const r = optimizeCutting([piece(5000, 'p')], 5800, { kerfMm: 3, allowanceMm: 700, strategy: OPT2 })
    expect(r.cuttingPatterns[0].offcutMm).toBe(794)
    expect(r.cuttingPatterns[0].isReusableOffcut).toBe(true)
    expect(r.wastePercentage).toBe(0)
    expect(r.reusableOffcutTotalMm).toBe(794)
    expect(r.fellBackToMinBars).toBe(false)
  })

  it('đoạn dư < ngưỡng thì không có phôi: fallback về Option 1 kèm thông báo', () => {
    const r = optimizeCutting([piece(5000, 'p')], 5800, { kerfMm: 3, allowanceMm: 800, strategy: OPT2 })
    expect(r.cuttingPatterns[0].isReusableOffcut).toBe(false)
    expect(r.wastePercentage).toBe(13.69)
    expect(r.fellBackToMinBars).toBe(true)
    expect(r.notice).toBe(FALLBACK_NOTICE)
  })

  it('so sánh chặt: dư 794 không được tính là đạt ngưỡng 794,5', () => {
    const r = optimizeCutting([piece(5000, 'p')], 5800, { kerfMm: 3, allowanceMm: 794.5, strategy: OPT2 })
    expect(r.cuttingPatterns[0].isReusableOffcut).toBe(false)
    expect(r.fellBackToMinBars).toBe(true)
  })

  it('KHÔNG khui thêm cây để lấy phôi: 4 thanh vừa 1 cây thì vẫn 1 cây và fallback', () => {
    const pieces = Array.from({ length: 4 }, (_, i) => piece(244, `p${i}`))
    const r = optimizeCutting(pieces, 1000, { kerfMm: 3, allowanceMm: 500, strategy: OPT2 })
    expect(r.totalStockBars).toBe(1)
    expect(r.fellBackToMinBars).toBe(true)
  })

  it('ca "4 thanh cánh cửa đi": vừa 1 cây (~5464mm), dư ~336 < 700 nên fallback, vẫn 1 cây', () => {
    const pieces = [
      piece(2155, 'D01-CĐ-1', 45),
      piece(2155, 'D01-CĐ-2', 45),
      piece(560, 'D01-CN-1', 45),
      piece(560, 'D01-CN-2', 45),
    ]
    const r = optimizeCutting(pieces, 5800, { kerfMm: 3, allowanceMm: 700, strategy: OPT2 })
    expect(r.totalStockBars).toBe(1)
    expect(r.cuttingPatterns[0].isReusableOffcut).toBe(false)
    expect(r.fellBackToMinBars).toBe(true)
  })

  it('QUAN TRỌNG NHẤT: cùng số cây với Option 1 nhưng vẫn gom được phôi', () => {
    // Tổng chiếm chỗ 10000 trên 2 cây 6000. Option 1 dàn đều 1000 + 1000 (không có phôi nào >= 1500).
    // Option 2 dồn: 1 cây khít 6000 (3000 + 3000), cây còn lại dư 2000 là phôi.
    const pieces = [piece(2994, 'a'), piece(2994, 'b'), piece(1994, 'c'), piece(1994, 'd')]
    const o1 = optimizeCutting(pieces, 6000, { kerfMm: 3, strategy: OPT1 })
    const o2 = optimizeCutting(pieces, 6000, { kerfMm: 3, allowanceMm: 1500, strategy: OPT2 })

    expect(o1.totalStockBars).toBe(2)
    expect(o2.totalStockBars).toBe(o1.totalStockBars)
    expect(o2.fellBackToMinBars).toBe(false)
    expect(o2.notice).toBeNull()

    const reusable = o2.cuttingPatterns.filter((b) => b.isReusableOffcut)
    expect(reusable).toHaveLength(1)
    expect(reusable[0].offcutMm).toBe(2000)
    expect(o2.reusableOffcutTotalMm).toBe(2000)
    expect(o2.wastePercentage).toBe(0)
  })

  it('allowance = 0 hoặc không nhập thì chạy như Option 1, không báo fallback', () => {
    const pieces = [piece(2994, 'a'), piece(2994, 'b'), piece(1994, 'c'), piece(1994, 'd')]
    const o1 = optimizeCutting(pieces, 6000, { kerfMm: 3, strategy: OPT1 })
    const o2 = optimizeCutting(pieces, 6000, { kerfMm: 3, strategy: OPT2 })
    expect(o2).toEqual(o1)
  })

  it('allowance lớn hơn cả cây thì không thể có phôi: fallback', () => {
    const r = optimizeCutting([piece(1000, 'p')], 5800, { allowanceMm: 6000, strategy: OPT2 })
    expect(r.fellBackToMinBars).toBe(true)
    expect(r.totalStockBars).toBe(1)
  })
})

describe('Bất biến (kiểm tra ngẫu nhiên có seed cố định)', () => {
  // PRNG đơn giản, cố định seed để test lặp lại được
  const makeRng = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return seed / 4294967296
  }

  it('Option 2 không bao giờ dùng nhiều cây hơn Option 1; mọi thanh đúng 1 lần; không cây nào tràn', () => {
    const rng = makeRng(20260101)
    for (let c = 0; c < 300; c++) {
      const n = 3 + Math.floor(rng() * 12)
      const pieces: CutPieceInput[] = Array.from({ length: n }, (_, i) =>
        piece(300 + Math.floor(rng() * 2500), `p${i}`, rng() < 0.5 ? 45 : 90),
      )
      const allowance = 300 + Math.floor(rng() * 2200)
      const trimMm = rng() < 0.3 ? Math.floor(rng() * 100) : 0

      const o1 = optimizeCutting(pieces, 5800, { kerfMm: 3, trimMm, allowanceMm: allowance, strategy: OPT1 })
      const o2 = optimizeCutting(pieces, 5800, { kerfMm: 3, trimMm, allowanceMm: allowance, strategy: OPT2 })

      // Lời cam kết: chọn Option 2 không bao giờ tốn thêm cây
      expect(o2.totalStockBars).toBeLessThanOrEqual(o1.totalStockBars)
      // Option 1 không có phôi
      expect(o1.cuttingPatterns.some((b) => b.isReusableOffcut)).toBe(false)

      for (const result of [o1, o2]) {
        const labels = result.cuttingPatterns.flatMap((b) => b.cuts.map((x) => x.pieceLabel)).sort()
        expect(labels).toEqual(pieces.map((p) => p.pieceLabel).sort())
        for (const bar of result.cuttingPatterns) {
          expect(bar.offcutMm).toBeGreaterThanOrEqual(0)
          if (bar.isReusableOffcut) expect(bar.offcutMm).toBeGreaterThanOrEqual(allowance - 0.01)
        }
      }
      // Fallback <=> không có phôi
      expect(o2.fellBackToMinBars).toBe(!o2.cuttingPatterns.some((b) => b.isReusableOffcut))
      if (o2.fellBackToMinBars) expect(o2.cuttingPatterns).toEqual(o1.cuttingPatterns)
    }
  })
})

describe('Lỗi đầu vào và detectFallback', () => {
  it('thanh dài hơn cây thì báo lỗi', () => {
    expect(() => optimizeCutting([piece(5800, 'p')], 5800)).toThrow()
  })

  it('phần méo >= chiều dài cây thì báo lỗi', () => {
    expect(() => optimizeCutting([piece(100, 'p')], 5800, { trimMm: 5800 })).toThrow()
  })

  it('không có thanh nào thì trả rỗng', () => {
    const r = optimizeCutting([], 5800)
    expect(r.totalStockBars).toBe(0)
    expect(r.fellBackToMinBars).toBe(false)
  })

  it('detectFallback suy ra từ dữ liệu đã lưu', () => {
    expect(detectFallback(OPT2, 700, [{ isReusableOffcut: false }])).toBe(true)
    expect(detectFallback(OPT2, 700, [{ isReusableOffcut: true }])).toBe(false)
    expect(detectFallback(OPT1, 700, [{ isReusableOffcut: false }])).toBe(false)
    expect(detectFallback(OPT2, 0, [{ isReusableOffcut: false }])).toBe(false)
  })
})
