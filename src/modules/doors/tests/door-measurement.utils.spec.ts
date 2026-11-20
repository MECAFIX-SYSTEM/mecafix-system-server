import { describe, expect, it } from '@jest/globals'
import { calculateDoorPriceBreakdown, calculateProjectQuoted } from '../door-measurement.utils'

describe('door quote price breakdown', () => {
  it('calculates frame and glass using separate per-square-meter rates and snapshots', () => {
    const door = {
      rawWidth: 2000,
      rawHeight: 1000,
      quantity: 1,
      numPanels: 2,
      componentMeasurements: [
        {
          position: 'SINGLE',
          doorType: 'CASEMENT_DOOR',
          rawWidth: 2000,
          rawHeight: 1000,
          glassWidthTheory: 800,
          glassHeightTheory: 1000,
        },
      ],
      framePriceSnapshot: 1_750_000,
      glassPriceSnapshot: 880_000,
    }

    expect(calculateDoorPriceBreakdown(door)).toEqual({
      frameAreaM2: 2,
      glassAreaM2: 1.6,
      framePricePerM2: 1_750_000,
      glassPricePerM2: 880_000,
      frameTotal: 3_500_000,
      glassTotal: 1_408_000,
      total: 4_908_000,
    })
    expect(calculateProjectQuoted([door])).toBe(4_908_000)
  })

  it('keeps old project-wide quotes stable when legacy doors have no glass price snapshot', () => {
    const legacyDoor = {
      rawWidth: 1000,
      rawHeight: 1000,
      quantity: 1,
      componentMeasurements: [],
    }

    expect(calculateProjectQuoted([legacyDoor], 2_500_000)).toBe(2_500_000)
  })

  it('calculates a mixed-system project from each door’s own price snapshots', () => {
    const doors = [
      {
        rawWidth: 1000,
        rawHeight: 1000,
        quantity: 1,
        framePriceSnapshot: 1_750_000,
        glassPriceSnapshot: 880_000,
        glassWidthTheory: 800,
        glassHeightTheory: 1000,
      },
      {
        rawWidth: 1000,
        rawHeight: 1000,
        quantity: 2,
        framePriceSnapshot: 1_450_000,
        glassPriceSnapshot: 1_200_000,
        glassWidthTheory: 700,
        glassHeightTheory: 1000,
      },
    ]

    expect(calculateProjectQuoted(doors)).toBe(1_750_000 + 704_000 + 2 * (1_450_000 + 840_000))
  })
})
