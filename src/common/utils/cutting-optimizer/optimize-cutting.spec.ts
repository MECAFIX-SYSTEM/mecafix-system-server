import { CutPieceInput, optimizeCutting } from './index'

const piece = (length: number, label: string, angle = 90): CutPieceInput => ({
  length,
  pieceLabel: label,
  cutAngleLeft: angle,
  cutAngleRight: angle,
})

const OPT1 = 'MIN_STOCK_BARS' as const
const OPT2 = 'PRIORITIZE_REUSABLE_OFFCUTS' as const

const makeRng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296
  return seed / 4294967296
}

describe('Option 1 (MIN_STOCK_BARS): mọi đoạn dư đều là hao phí', () => {
  it('bỏ qua allowance: không có phôi, đoạn dư tính hết vào hao phí', () => {
    const r = optimizeCutting([piece(5000, 'p')], 5800, { kerfMm: 3, allowanceMm: 700, strategy: OPT1 })
    expect(r.cuttingPatterns[0].offcutMm).toBe(794)
    expect(r.cuttingPatterns[0].isReusableOffcut).toBe(false)
    expect(r.wastePercentage).toBe(13.69) // 794 / 5800
  })

  it('kết quả giống hệt nhau dù allowance là bao nhiêu', () => {
    const pieces = [piece(2994, 'a'), piece(2994, 'b'), piece(1994, 'c'), piece(1994, 'd')]
    const a = optimizeCutting(pieces, 6000, { kerfMm: 3, strategy: OPT1 })
    const b = optimizeCutting(pieces, 6000, { kerfMm: 3, allowanceMm: 1500, strategy: OPT1 })
    expect(b).toEqual(a)
  })

  it('đổi lưỡi cưa làm đổi đoạn dư và % hao hụt', () => {
    const std = optimizeCutting([piece(5000, 'p')], 5800, { kerfMm: 3 })
    const wide = optimizeCutting([piece(5000, 'p')], 5800, { kerfMm: 10 })
    expect(std.cuttingPatterns[0].offcutMm).toBe(794)
    expect(std.wastePercentage).toBe(13.69)
    expect(wide.cuttingPatterns[0].offcutMm).toBe(780)
    expect(wide.wastePercentage).toBe(13.45)
  })

  it('4 thanh 244 xếp khít đúng 1 cây 1000', () => {
    const pieces = Array.from({ length: 4 }, (_, i) => piece(244, `p${i}`))
    const r = optimizeCutting(pieces, 1000, { kerfMm: 3 })
    expect(r.totalStockBars).toBe(1)
    expect(r.cuttingPatterns[0].offcutMm).toBe(0)
  })

  it('cây đầu đầy trước, đoạn dư dồn xuống cây cuối', () => {
    const pieces = [piece(2994, 'a'), piece(2994, 'b'), piece(1994, 'c'), piece(1994, 'd')]
    const r = optimizeCutting(pieces, 6000, { kerfMm: 3, strategy: OPT1 })
    expect(r.totalStockBars).toBe(2)
    expect(r.cuttingPatterns.map((b) => b.offcutMm)).toEqual([0, 2000])
    expect(r.wastePercentage).toBe(16.67) // 2000 / 12000
  })
})

describe('Option 2 (PRIORITIZE_REUSABLE_OFFCUTS): chỉ đoạn dư < số dư mong muốn mới là hao phí', () => {
  it('đoạn dư >= số dư mong muốn: là phôi, hao phí = 0', () => {
    const r = optimizeCutting([piece(5000, 'p')], 5800, { kerfMm: 3, allowanceMm: 700, strategy: OPT2 })
    expect(r.cuttingPatterns[0].offcutMm).toBe(794)
    expect(r.cuttingPatterns[0].isReusableOffcut).toBe(true)
    expect(r.wastePercentage).toBe(0)
  })

  it('đoạn dư < số dư mong muốn: tính hao phí như Option 1', () => {
    const r = optimizeCutting([piece(5000, 'p')], 5800, { kerfMm: 3, allowanceMm: 800, strategy: OPT2 })
    expect(r.cuttingPatterns[0].isReusableOffcut).toBe(false)
    expect(r.wastePercentage).toBe(13.69)
  })

  it('so sánh chặt: đoạn dư 794 không đạt ngưỡng 794,5', () => {
    const r = optimizeCutting([piece(5000, 'p')], 5800, { kerfMm: 3, allowanceMm: 794.5, strategy: OPT2 })
    expect(r.cuttingPatterns[0].isReusableOffcut).toBe(false)
    expect(r.wastePercentage).toBe(13.69)
  })

  it('đoạn dư đúng bằng ngưỡng thì là phôi', () => {
    const r = optimizeCutting([piece(5000, 'p')], 5800, { kerfMm: 3, allowanceMm: 794, strategy: OPT2 })
    expect(r.cuttingPatterns[0].isReusableOffcut).toBe(true)
    expect(r.wastePercentage).toBe(0)
  })

  it('nhiều cây: chỉ cộng các đoạn dư nhỏ hơn ngưỡng vào hao phí', () => {
    // Cây 1 dư 0, cây 2 dư 2000
    const pieces = [piece(2994, 'a'), piece(2994, 'b'), piece(1994, 'c'), piece(1994, 'd')]
    const small = optimizeCutting(pieces, 6000, { kerfMm: 3, allowanceMm: 1500, strategy: OPT2 })
    expect(small.cuttingPatterns.map((b) => b.isReusableOffcut)).toEqual([false, true])
    expect(small.wastePercentage).toBe(0) // đoạn dư 0 không tạo hao phí, 2000 là phôi

    const large = optimizeCutting(pieces, 6000, { kerfMm: 3, allowanceMm: 2500, strategy: OPT2 })
    expect(large.cuttingPatterns.map((b) => b.isReusableOffcut)).toEqual([false, false])
    expect(large.wastePercentage).toBe(16.67) // 2000 < 2500 nên tính hao phí
  })

  it('allowance = 0 hoặc không nhập: chạy y hệt Option 1', () => {
    const pieces = [piece(2994, 'a'), piece(2994, 'b'), piece(1994, 'c'), piece(1994, 'd')]
    const o1 = optimizeCutting(pieces, 6000, { kerfMm: 3, strategy: OPT1 })
    expect(optimizeCutting(pieces, 6000, { kerfMm: 3, strategy: OPT2 })).toEqual(o1)
    expect(optimizeCutting(pieces, 6000, { kerfMm: 3, allowanceMm: 0, strategy: OPT2 })).toEqual(o1)
  })

  it('allowance lớn hơn chiều dài khả dụng: không đoạn dư nào đạt, hao phí như Option 1', () => {
    const o1 = optimizeCutting([piece(1000, 'p')], 5800, { strategy: OPT1 })
    const o2 = optimizeCutting([piece(1000, 'p')], 5800, { allowanceMm: 6000, strategy: OPT2 })
    expect(o2).toEqual(o1)
  })
})

describe('Cả 2 option cùng số cây ít nhất', () => {
  const STOCK = 5800
  const KERF = 3
  const loss = (angle: number) => KERF + (angle === 90 ? 0 : 1.2)

  /** Vét cạn mọi cách chia (chỉ cho n nhỏ): số cây ít nhất có thể */
  function minBarsByBruteForce(sizes: number[], capacity: number): number {
    let best = Infinity
    const used: number[] = []
    const rec = (i: number) => {
      if (used.length >= best) return
      if (i === sizes.length) {
        best = used.length
        return
      }
      for (let b = 0; b <= used.length; b++) {
        if (b === used.length) {
          used.push(sizes[i])
          rec(i + 1)
          used.pop()
        } else if (used[b] + sizes[i] <= capacity + 1e-6) {
          used[b] += sizes[i]
          rec(i + 1)
          used[b] -= sizes[i]
        }
      }
    }
    rec(0)
    return best
  }

  const randomCase = (rng: () => number) => {
    const n = 3 + Math.floor(rng() * 6)
    const pieces: CutPieceInput[] = Array.from({ length: n }, (_, i) => ({
      length: 300 + Math.floor(rng() * 2600),
      pieceLabel: `p${i}`,
      cutAngleLeft: rng() < 0.5 ? 45 : 90,
      cutAngleRight: rng() < 0.5 ? 45 : 90,
    }))
    const sizes = pieces.map((p) => p.length + loss(p.cutAngleLeft ?? 45) + loss(p.cutAngleRight ?? 45))
    return { pieces, sizes, allowance: 300 + Math.floor(rng() * 1500) }
  }

  it('số cây đúng bằng số cây nhỏ nhất (đối chiếu vét cạn), 2 option bằng nhau, sơ đồ giống hệt', () => {
    const rng = makeRng(424242)
    for (let c = 0; c < 300; c++) {
      const { pieces, sizes, allowance } = randomCase(rng)
      const min = minBarsByBruteForce(sizes, STOCK)
      const o1 = optimizeCutting(pieces, STOCK, { kerfMm: KERF, allowanceMm: allowance, strategy: OPT1 })
      const o2 = optimizeCutting(pieces, STOCK, { kerfMm: KERF, allowanceMm: allowance, strategy: OPT2 })
      expect(o1.totalStockBars).toBe(min)
      expect(o2.totalStockBars).toBe(min)
      // Chỉ khác cách tính hao phí, cách xếp thanh vào cây giống nhau
      expect(o2.cuttingPatterns.map((b) => b.cuts)).toEqual(o1.cuttingPatterns.map((b) => b.cuts))
    }
  })

  it('hao phí: Option 1 tính mọi đoạn dư, Option 2 chỉ tính đoạn dư nhỏ hơn số dư mong muốn', () => {
    const rng = makeRng(424242)
    for (let c = 0; c < 300; c++) {
      const { pieces, allowance } = randomCase(rng)
      const o1 = optimizeCutting(pieces, STOCK, { kerfMm: KERF, allowanceMm: allowance, strategy: OPT1 })
      const o2 = optimizeCutting(pieces, STOCK, { kerfMm: KERF, allowanceMm: allowance, strategy: OPT2 })

      const pct = (result: typeof o1, isWaste: (offcut: number) => boolean) => {
        const scrap = result.cuttingPatterns.reduce((s, b) => s + (isWaste(b.offcutMm) ? b.offcutMm : 0), 0)
        return (scrap / (result.totalStockBars * STOCK)) * 100
      }
      expect(Math.abs(o1.wastePercentage - pct(o1, () => true))).toBeLessThan(0.02)
      expect(Math.abs(o2.wastePercentage - pct(o2, (offcut) => offcut < allowance - 1e-6))).toBeLessThan(0.02)
      expect(o2.wastePercentage).toBeLessThanOrEqual(o1.wastePercentage + 1e-9)
    }
  })

  it('mọi thanh xuất hiện đúng 1 lần, không cây nào tràn', () => {
    const rng = makeRng(20260101)
    for (let c = 0; c < 300; c++) {
      const n = 3 + Math.floor(rng() * 12)
      const pieces: CutPieceInput[] = Array.from({ length: n }, (_, i) =>
        piece(300 + Math.floor(rng() * 2500), `p${i}`, rng() < 0.5 ? 45 : 90),
      )
      const trimMm = rng() < 0.3 ? Math.floor(rng() * 100) : 0
      const r = optimizeCutting(pieces, 5800, { kerfMm: 3, trimMm, allowanceMm: 700, strategy: OPT2 })
      expect(r.cuttingPatterns.flatMap((b) => b.cuts.map((x) => x.pieceLabel)).sort()).toEqual(
        pieces.map((p) => p.pieceLabel).sort(),
      )
      for (const bar of r.cuttingPatterns) expect(bar.offcutMm).toBeGreaterThanOrEqual(0)
    }
  })
})

describe('Lỗi đầu vào', () => {
  it('thanh dài hơn cây thì báo lỗi', () => {
    expect(() => optimizeCutting([piece(5800, 'p')], 5800)).toThrow()
  })

  it('phần méo >= chiều dài cây thì báo lỗi', () => {
    expect(() => optimizeCutting([piece(100, 'p')], 5800, { trimMm: 5800 })).toThrow()
  })

  it('không có thanh nào thì trả rỗng', () => {
    const r = optimizeCutting([], 5800)
    expect(r).toEqual({ totalStockBars: 0, wastePercentage: 0, cuttingPatterns: [] })
  })
})
