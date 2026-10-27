import { CutPieceInput, detectFallback, detectOption2Failure, optimizeCutting } from './index'

const piece = (length: number, label: string, angle = 90): CutPieceInput => ({
  length,
  pieceLabel: label,
  cutAngleLeft: angle,
  cutAngleRight: angle,
})

const OPT1 = 'MIN_STOCK_BARS' as const
const OPT2 = 'PRIORITIZE_REUSABLE_OFFCUTS' as const

// PRNG đơn giản, cố định seed để test lặp lại được
const makeRng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296
  return seed / 4294967296
}

describe('Option 1 (MIN_STOCK_BARS): vắt kiệt, không nhập số dư, không có phôi', () => {
  it('bỏ qua allowance: không bao giờ gắn cờ phôi, mọi offcut là rác', () => {
    const r = optimizeCutting([piece(5000, 'p')], 5800, { kerfMm: 3, allowanceMm: 700, strategy: OPT1 })
    expect(r.cuttingPatterns[0].offcutMm).toBe(794)
    expect(r.cuttingPatterns[0].isReusableOffcut).toBe(false)
    expect(r.wastePercentage).toBe(13.69)
    expect(r.reusableOffcutTotalMm).toBe(0)
    expect(r.fellBackToMinBars).toBe(false)
    expect(r.option2Failure).toBeNull()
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

  it('vắt kiệt: cây đầu đầy trước, rác dồn xuống cây cuối', () => {
    const pieces = [piece(2994, 'a'), piece(2994, 'b'), piece(1994, 'c'), piece(1994, 'd')]
    const r = optimizeCutting(pieces, 6000, { kerfMm: 3, strategy: OPT1 })
    expect(r.totalStockBars).toBe(2)
    expect(r.cuttingPatterns.map((b) => b.offcutMm)).toEqual([0, 2000])
  })

  it('ca cửa sổ 2 KBĐ + 2 KBN: cây 1 nhận 3 thanh, cây 2 nhận 1 thanh', () => {
    const pieces = [
      piece(1700, 'S01-KBĐ-1', 45),
      piece(1700, 'S01-KBĐ-2', 45),
      piece(1360, 'S01-KBN-1', 45),
      piece(1360, 'S01-KBN-2', 45),
    ]
    const r = optimizeCutting(pieces, 5800, { kerfMm: 3, strategy: OPT1 })
    expect(r.totalStockBars).toBe(2)
    expect(r.cuttingPatterns[0].cuts).toHaveLength(3)
    expect(r.cuttingPatterns[0].offcutMm).toBe(1014.8)
    expect(r.cuttingPatterns[1].cuts).toHaveLength(1)
    expect(r.cuttingPatterns[1].offcutMm).toBe(4431.6)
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
    expect(r.option2Failure).toBeNull()
  })

  it('đoạn dư < ngưỡng: fallback về Option 1, lý do NO_REUSABLE_OFFCUT kèm gợi ý hạ số dư', () => {
    const r = optimizeCutting([piece(5000, 'p')], 5800, { kerfMm: 3, allowanceMm: 800, strategy: OPT2 })
    expect(r.cuttingPatterns[0].isReusableOffcut).toBe(false)
    expect(r.wastePercentage).toBe(13.69)
    expect(r.fellBackToMinBars).toBe(true)
    expect(r.option2Failure).toBe('NO_REUSABLE_OFFCUT')
    expect(r.notice).toContain('800mm')
    expect(r.notice).toContain('không quá 794mm')
  })

  it('gợi ý số dư trong thông báo là đúng: hạ về 794 thì Option 2 chạy được', () => {
    const r = optimizeCutting([piece(5000, 'p')], 5800, { kerfMm: 3, allowanceMm: 794, strategy: OPT2 })
    expect(r.fellBackToMinBars).toBe(false)
    expect(r.cuttingPatterns[0].isReusableOffcut).toBe(true)
  })

  it('so sánh chặt: dư 794 không được tính là đạt ngưỡng 794,5', () => {
    const r = optimizeCutting([piece(5000, 'p')], 5800, { kerfMm: 3, allowanceMm: 794.5, strategy: OPT2 })
    expect(r.cuttingPatterns[0].isReusableOffcut).toBe(false)
    expect(r.fellBackToMinBars).toBe(true)
    expect(r.option2Failure).toBe('NO_REUSABLE_OFFCUT')
  })

  it('KHÔNG khui thêm cây để lấy phôi: 4 thanh vừa 1 cây thì vẫn 1 cây và fallback', () => {
    const pieces = Array.from({ length: 4 }, (_, i) => piece(244, `p${i}`))
    const r = optimizeCutting(pieces, 1000, { kerfMm: 3, allowanceMm: 500, strategy: OPT2 })
    expect(r.totalStockBars).toBe(1)
    expect(r.fellBackToMinBars).toBe(true)
    expect(r.option2Failure).toBe('NO_REUSABLE_OFFCUT')
    // Các cây cắt khít, không còn đoạn dư nào để gợi ý hạ số dư
    expect(r.notice).toContain('cắt khít')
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
    expect(r.option2Failure).toBe('NO_REUSABLE_OFFCUT')
  })

  it('QUAN TRỌNG NHẤT: cùng số cây với Option 1 nhưng vẫn gom được phôi', () => {
    // Tổng chiếm chỗ 10000 trên 2 cây 6000. Option 1 vắt kiệt: 1 cây khít 6000, cây còn lại dư 2000.
    // Option 2 cho cùng số cây và đánh dấu khúc dư 2000 là phôi (không tính hao hụt).
    const pieces = [piece(2994, 'a'), piece(2994, 'b'), piece(1994, 'c'), piece(1994, 'd')]
    const o1 = optimizeCutting(pieces, 6000, { kerfMm: 3, strategy: OPT1 })
    const o2 = optimizeCutting(pieces, 6000, { kerfMm: 3, allowanceMm: 1500, strategy: OPT2 })

    expect(o1.totalStockBars).toBe(2)
    expect(o2.totalStockBars).toBe(o1.totalStockBars)
    expect(o2.fellBackToMinBars).toBe(false)
    expect(o2.option2Failure).toBeNull()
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

  it('allowance >= chiều dài khả dụng: fallback với lý do ALLOWANCE_TOO_LARGE', () => {
    const r = optimizeCutting([piece(1000, 'p')], 5800, { allowanceMm: 6000, strategy: OPT2 })
    expect(r.fellBackToMinBars).toBe(true)
    expect(r.option2Failure).toBe('ALLOWANCE_TOO_LARGE')
    expect(r.notice).toContain('6000mm')
    expect(r.totalStockBars).toBe(1)
  })

  it('allowance so với chiều dài khả dụng đã trừ phần méo: 5750 = ngưỡng thì vẫn ALLOWANCE_TOO_LARGE', () => {
    const r = optimizeCutting([piece(1000, 'p')], 5800, { trimMm: 50, allowanceMm: 5750, strategy: OPT2 })
    expect(r.option2Failure).toBe('ALLOWANCE_TOO_LARGE')
  })
})

describe('Bất biến (kiểm tra ngẫu nhiên có seed cố định)', () => {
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
      // Option 1 không có phôi và không có lỗi Option 2
      expect(o1.cuttingPatterns.some((b) => b.isReusableOffcut)).toBe(false)
      expect(o1.option2Failure).toBeNull()

      for (const result of [o1, o2]) {
        const labels = result.cuttingPatterns.flatMap((b) => b.cuts.map((x) => x.pieceLabel)).sort()
        expect(labels).toEqual(pieces.map((p) => p.pieceLabel).sort())
        for (const bar of result.cuttingPatterns) {
          expect(bar.offcutMm).toBeGreaterThanOrEqual(0)
          if (bar.isReusableOffcut) expect(bar.offcutMm).toBeGreaterThanOrEqual(allowance - 0.01)
        }
      }
      // Fallback <=> không có phôi <=> có lý do lỗi <=> có thông báo
      const noReusable = !o2.cuttingPatterns.some((b) => b.isReusableOffcut)
      expect(o2.fellBackToMinBars).toBe(noReusable)
      expect(o2.option2Failure !== null).toBe(noReusable)
      expect(o2.notice !== null).toBe(noReusable)
      if (o2.fellBackToMinBars) expect(o2.cuttingPatterns).toEqual(o1.cuttingPatterns)
    }
  })

  it('Option 1: không có thanh nào ở cây sau lọt vừa đoạn dư của cây trước', () => {
    const rng = makeRng(777)
    for (let c = 0; c < 300; c++) {
      const n = 3 + Math.floor(rng() * 12)
      const pieces: CutPieceInput[] = Array.from({ length: n }, (_, i) =>
        piece(300 + Math.floor(rng() * 2500), `p${i}`, rng() < 0.5 ? 45 : 90),
      )
      const r = optimizeCutting(pieces, 5800, { kerfMm: 3, strategy: OPT1 })
      const bars = r.cuttingPatterns
      for (let i = 0; i < bars.length; i++) {
        for (let j = i + 1; j < bars.length; j++) {
          for (const cut of bars[j].cuts) {
            expect(cut.length + cut.lossMm).toBeGreaterThan(bars[i].offcutMm - 0.01)
          }
        }
      }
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
    expect(r.option2Failure).toBeNull()
  })

  it('detectFallback suy ra từ dữ liệu đã lưu', () => {
    expect(detectFallback(OPT2, 700, [{ isReusableOffcut: false }])).toBe(true)
    expect(detectFallback(OPT2, 700, [{ isReusableOffcut: true }])).toBe(false)
    expect(detectFallback(OPT1, 700, [{ isReusableOffcut: false }])).toBe(false)
    expect(detectFallback(OPT2, 0, [{ isReusableOffcut: false }])).toBe(false)
  })

  it('detectOption2Failure phân biệt được lý do từ dữ liệu đã lưu', () => {
    const bars = [{ isReusableOffcut: false, stockLength: 5800, trimMm: 0 }]
    expect(detectOption2Failure(OPT2, 700, bars)).toBe('NO_REUSABLE_OFFCUT')
    expect(detectOption2Failure(OPT2, 5800, bars)).toBe('ALLOWANCE_TOO_LARGE')
    expect(detectOption2Failure(OPT2, 5750, [{ isReusableOffcut: false, stockLength: 5800, trimMm: 50 }])).toBe(
      'ALLOWANCE_TOO_LARGE',
    )
    expect(detectOption2Failure(OPT2, 700, [{ isReusableOffcut: true, stockLength: 5800 }])).toBeNull()
    expect(detectOption2Failure(OPT1, 700, bars)).toBeNull()
  })
})
