import { DoorType, AluminumSystem } from '@prisma/client'

export interface CalculationResult {
  glassWidthTheory: number
  glassHeightTheory: number
  sashWidth: number
  sashHeight: number
}

export interface CustomDeductions {
  doorWidthDeduction?: number
  doorHeightDeduction?: number
  glassWidthDeduction?: number
  glassHeightDeduction?: number
}

export class DoorCalculationEngine {
  static calculate(
    doorType: DoorType,
    _system: AluminumSystem,
    rawWidth: number,
    rawHeight: number,
    numPanels = 1,
    custom?: CustomDeductions,
  ): CalculationResult {
    let glassWidthTheory: number
    let glassHeightTheory: number
    let sashWidth = 0
    let sashHeight = 0

    switch (doorType) {
      case DoorType.CASEMENT_DOOR: {
        const isTwoPanel = numPanels === 2
        const frameWidthDeduction = custom?.doorWidthDeduction ?? (isTwoPanel ? 86 : 80)
        const frameHeightDeduction = custom?.doorHeightDeduction ?? (isTwoPanel ? 50 : 45)
        const glassDeduction = custom?.glassWidthDeduction ?? 145
        sashWidth = rawWidth - frameWidthDeduction
        if (isTwoPanel) sashWidth /= 2
        sashHeight = rawHeight - frameHeightDeduction
        glassWidthTheory = sashWidth - glassDeduction
        glassHeightTheory = sashHeight - glassDeduction
        break
      }
      case DoorType.CASEMENT_WINDOW: {
        const isTwoPanel = numPanels === 2
        const frameWidthDeduction = custom?.doorWidthDeduction ?? (isTwoPanel ? 54 : 48)
        const frameHeightDeduction = custom?.doorHeightDeduction ?? 48
        const glassDeduction = custom?.glassWidthDeduction ?? 130
        sashWidth = rawWidth - frameWidthDeduction
        if (isTwoPanel) sashWidth /= 2
        sashHeight = rawHeight - frameHeightDeduction
        glassWidthTheory = sashWidth - glassDeduction
        glassHeightTheory = sashHeight - glassDeduction
        break
      }
      case DoorType.FIXED_WINDOW:
        glassWidthTheory = rawWidth - (custom?.glassWidthDeduction ?? 72)
        glassHeightTheory = rawHeight - (custom?.glassHeightDeduction ?? 72)
        break
      default:
        glassWidthTheory = rawWidth - 100
        glassHeightTheory = rawHeight - 100
        break
    }

    return {
      glassWidthTheory: Math.round(glassWidthTheory * 100) / 100,
      glassHeightTheory: Math.round(glassHeightTheory * 100) / 100,
      sashWidth: Math.round(sashWidth * 100) / 100,
      sashHeight: Math.round(sashHeight * 100) / 100,
    }
  }
}
