import { describe, expect, it } from '@jest/globals'
import { AluminumSystem } from '@prisma/client'
import { ALUMINUM_SYSTEM_CATALOG_DEFAULTS, GLASS_TYPE_CATALOG_DEFAULTS } from '../pricing-catalog.defaults'

describe('pricing catalog defaults', () => {
  it('provides distinct sample formulas and frame rates for the additional systems', () => {
    const expected = [
      { system: AluminumSystem.XINGFA_55, framePricePerM2: 1_550_000 },
      { system: AluminumSystem.PMA_55, framePricePerM2: 1_450_000 },
      { system: AluminumSystem.VIET_PHAP_4500, framePricePerM2: 1_350_000 },
    ]

    const entries = expected.map((item) => {
      const catalog = ALUMINUM_SYSTEM_CATALOG_DEFAULTS.find((entry) => entry.system === item.system)
      expect(catalog).toBeDefined()
      expect(catalog?.framePricePerM2).toBe(item.framePricePerM2)
      expect(catalog?.formulaVerified).toBe(false)
      expect(catalog?.isSamplePrice).toBe(true)
      return catalog?.calculationFormula
    })

    expect(new Set(entries.map((formula) => JSON.stringify(formula))).size).toBe(expected.length)
  })

  it('provides positive glass sample rates', () => {
    expect(GLASS_TYPE_CATALOG_DEFAULTS.length).toBeGreaterThan(1)
    expect(GLASS_TYPE_CATALOG_DEFAULTS.every((glass) => glass.pricePerM2 > 0 && glass.isSamplePrice)).toBe(true)
  })
})
