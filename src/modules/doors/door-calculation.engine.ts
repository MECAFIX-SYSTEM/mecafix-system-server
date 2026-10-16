import { DoorType, AluminumSystem } from '@prisma/client'

export interface CalculatedCutItem {
  partName: string
  cutLengthMm: number
  cutAngleLeft: number
  cutAngleRight: number
  quantity: number
}

export interface CalculationResult {
  glassWidthTheory: number
  glassHeightTheory: number
  sashWidth: number // 0 nếu là vách Fix
  sashHeight: number // 0 nếu là vách Fix
  cutItems: CalculatedCutItem[]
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
    let glassW = 0
    let glassH = 0
    let sashWidthOut = 0
    let sashHeightOut = 0
    const cutItems: CalculatedCutItem[] = []

    switch (doorType) {
      // 1. CỬA ĐI MỞ QUAY (CASEMENT_DOOR)
      case DoorType.CASEMENT_DOOR: {
        if (numPanels === 2) {
          // --- CỬA ĐI 2 CÁNH ---
          const wDed = custom?.doorWidthDeduction ?? 86
          const hDed = custom?.doorHeightDeduction ?? 50
          const gDed = custom?.glassWidthDeduction ?? 145

          const sashH = rawHeight - hDed
          const sashW = (rawWidth - wDed) / 2 // CHIA 2

          sashWidthOut = sashW
          sashHeightOut = sashH

          glassH = sashH - gDed
          glassW = sashW - gDed

          cutItems.push({
            partName: 'Khung bao đứng',
            cutLengthMm: rawHeight,
            cutAngleLeft: 45,
            cutAngleRight: 90,
            quantity: 2,
          })
          cutItems.push({
            partName: 'Khung bao ngang',
            cutLengthMm: rawWidth,
            cutAngleLeft: 45,
            cutAngleRight: 45,
            quantity: 1,
          })
          cutItems.push({
            partName: 'Cánh đứng cửa đi',
            cutLengthMm: sashH,
            cutAngleLeft: 45,
            cutAngleRight: 45,
            quantity: 4,
          })
          cutItems.push({
            partName: 'Cánh ngang cửa đi',
            cutLengthMm: sashW,
            cutAngleLeft: 45,
            cutAngleRight: 45,
            quantity: 4,
          })
        } else {
          // --- CỬA ĐI 1 CÁNH ---
          const wDed = custom?.doorWidthDeduction ?? 80
          const hDed = custom?.doorHeightDeduction ?? 45
          const gDed = custom?.glassWidthDeduction ?? 145

          const sashH = rawHeight - hDed
          const sashW = rawWidth - wDed

          sashWidthOut = sashW
          sashHeightOut = sashH

          glassH = sashH - gDed
          glassW = sashW - gDed

          cutItems.push({
            partName: 'Khung bao đứng',
            cutLengthMm: rawHeight,
            cutAngleLeft: 45,
            cutAngleRight: 90,
            quantity: 2,
          })
          cutItems.push({
            partName: 'Khung bao ngang',
            cutLengthMm: rawWidth,
            cutAngleLeft: 45,
            cutAngleRight: 45,
            quantity: 1,
          })
          cutItems.push({
            partName: 'Cánh đứng cửa đi',
            cutLengthMm: sashH,
            cutAngleLeft: 45,
            cutAngleRight: 45,
            quantity: 2,
          })
          cutItems.push({
            partName: 'Cánh ngang cửa đi',
            cutLengthMm: sashW,
            cutAngleLeft: 45,
            cutAngleRight: 45,
            quantity: 2,
          })
        }
        break
      }

      // 2. CỬA SỔ MỞ QUAY / MỞ HẤT (CASEMENT_WINDOW)
      case DoorType.CASEMENT_WINDOW: {
        if (numPanels === 2) {
          // --- CỬA SỔ 2 CÁNH ---
          const wDed = custom?.doorWidthDeduction ?? 54
          const hDed = custom?.doorHeightDeduction ?? 48
          const gDed = custom?.glassWidthDeduction ?? 130

          const sashH = rawHeight - hDed
          const sashW = (rawWidth - wDed) / 2

          sashWidthOut = sashW
          sashHeightOut = sashH

          glassH = sashH - gDed
          glassW = sashW - gDed

          cutItems.push({
            partName: 'Khung bao đứng cửa sổ',
            cutLengthMm: rawHeight,
            cutAngleLeft: 45,
            cutAngleRight: 45,
            quantity: 2,
          })
          cutItems.push({
            partName: 'Khung bao ngang cửa sổ',
            cutLengthMm: rawWidth,
            cutAngleLeft: 45,
            cutAngleRight: 45,
            quantity: 2,
          })
          cutItems.push({
            partName: 'Cánh đứng cửa sổ',
            cutLengthMm: sashH,
            cutAngleLeft: 45,
            cutAngleRight: 45,
            quantity: 4,
          })
          cutItems.push({
            partName: 'Cánh ngang cửa sổ',
            cutLengthMm: sashW,
            cutAngleLeft: 45,
            cutAngleRight: 45,
            quantity: 4,
          })
        } else {
          // --- CỬA SỔ 1 CÁNH ---
          const wDed = custom?.doorWidthDeduction ?? 48
          const hDed = custom?.doorHeightDeduction ?? 48
          const gDed = custom?.glassWidthDeduction ?? 130

          const sashH = rawHeight - hDed
          const sashW = rawWidth - wDed

          sashWidthOut = sashW
          sashHeightOut = sashH

          glassH = sashH - gDed
          glassW = sashW - gDed

          cutItems.push({
            partName: 'Khung bao đứng cửa sổ',
            cutLengthMm: rawHeight,
            cutAngleLeft: 45,
            cutAngleRight: 45,
            quantity: 2,
          })
          cutItems.push({
            partName: 'Khung bao ngang cửa sổ',
            cutLengthMm: rawWidth,
            cutAngleLeft: 45,
            cutAngleRight: 45,
            quantity: 2,
          })
          cutItems.push({
            partName: 'Cánh đứng cửa sổ',
            cutLengthMm: sashH,
            cutAngleLeft: 45,
            cutAngleRight: 45,
            quantity: 2,
          })
          cutItems.push({
            partName: 'Cánh ngang cửa sổ',
            cutLengthMm: sashW,
            cutAngleLeft: 45,
            cutAngleRight: 45,
            quantity: 2,
          })
        }
        break
      }

      // 3. VÁCH KÍNH CỐ ĐỊNH (FIXED_WINDOW)
      case DoorType.FIXED_WINDOW: {
        const wDed = custom?.glassWidthDeduction ?? 72
        const hDed = custom?.glassHeightDeduction ?? 72

        glassW = rawWidth - wDed
        glassH = rawHeight - hDed

        cutItems.push({
          partName: 'Khung bao đứng vách kính',
          cutLengthMm: rawHeight,
          cutAngleLeft: 45,
          cutAngleRight: 45,
          quantity: 2,
        })
        cutItems.push({
          partName: 'Khung bao ngang vách kính',
          cutLengthMm: rawWidth,
          cutAngleLeft: 45,
          cutAngleRight: 45,
          quantity: 2,
        })
        break
      }

      default: {
        glassW = rawWidth - 100
        glassH = rawHeight - 100
        break
      }
    }

    return {
      glassWidthTheory: Math.round(glassW * 100) / 100,
      glassHeightTheory: Math.round(glassH * 100) / 100,
      sashWidth: Math.round(sashWidthOut * 100) / 100,
      sashHeight: Math.round(sashHeightOut * 100) / 100,
      cutItems: cutItems.map((item) => ({
        ...item,
        cutLengthMm: Math.round(item.cutLengthMm * 100) / 100,
      })),
    }
  }
}
