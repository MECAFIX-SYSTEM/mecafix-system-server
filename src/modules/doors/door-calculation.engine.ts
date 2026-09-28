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
  cutItems: CalculatedCutItem[]
}

export interface CustomDeductions {
  // Trừ hèm cánh
  doorWidthDeduction?: number
  doorHeightDeduction?: number
  // Trừ hèm kính từ cánh (hoặc từ phủ bì với Fix)
  glassWidthDeduction?: number
  glassHeightDeduction?: number
}

export class DoorCalculationEngine {
  /**
   * Tính toán bóc tách phôi nhôm và kích thước kính
   * Mặc định áp dụng công thức Khung Bao 65
   */
  static calculate(
    doorType: DoorType,
    system: AluminumSystem,
    rawWidth: number,
    rawHeight: number,
    numPanels = 1,
    custom?: CustomDeductions,
  ): CalculationResult {
    let glassW = 0
    let glassH = 0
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
          const sashW = (rawWidth - wDed) / 2

          glassH = sashH - gDed
          glassW = sashW - gDed

          // Khung bao cửa đi 2 cánh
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

          // Cánh cửa đi 2 cánh (2 cánh => 4 cây đứng, 4 cây ngang)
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

          glassH = sashH - gDed
          glassW = sashW - gDed

          // Khung bao cửa đi 1 cánh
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

          // Cánh cửa đi 1 cánh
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

          glassH = sashH - gDed
          glassW = sashW - gDed

          // Khung bao cửa sổ 2 cánh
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

          // Cánh cửa sổ 2 cánh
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

          glassH = sashH - gDed
          glassW = sashW - gDed

          // Khung bao cửa sổ 1 cánh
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

          // Cánh cửa sổ 1 cánh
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
        const fixDed = custom?.glassWidthDeduction ?? 72

        glassW = rawWidth - fixDed
        glassH = rawHeight - fixDed

        // Khung bao vách Fix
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

      // 4. CỬA LÙA (SLIDING_DOOR - Dự phòng)
      default: {
        const wDed = custom?.doorWidthDeduction ?? 50
        const hDed = custom?.doorHeightDeduction ?? 50
        const gDed = custom?.glassWidthDeduction ?? 140

        glassH = rawHeight - hDed - gDed
        glassW = (rawWidth - wDed) / (numPanels || 2) - gDed

        cutItems.push({
          partName: 'Ray khung đứng',
          cutLengthMm: rawHeight,
          cutAngleLeft: 90,
          cutAngleRight: 90,
          quantity: 2,
        })
        cutItems.push({
          partName: 'Ray khung ngang',
          cutLengthMm: rawWidth,
          cutAngleLeft: 90,
          cutAngleRight: 90,
          quantity: 2,
        })
        cutItems.push({
          partName: 'Cánh đứng lùa',
          cutLengthMm: rawHeight - hDed,
          cutAngleLeft: 90,
          cutAngleRight: 90,
          quantity: (numPanels || 2) * 2,
        })
        cutItems.push({
          partName: 'Cánh ngang lùa',
          cutLengthMm: (rawWidth - wDed) / (numPanels || 2),
          cutAngleLeft: 90,
          cutAngleRight: 90,
          quantity: (numPanels || 2) * 2,
        })
        break
      }
    }

    return {
      glassWidthTheory: Math.round(glassW * 100) / 100,
      glassHeightTheory: Math.round(glassH * 100) / 100,
      cutItems: cutItems.map((item) => ({
        ...item,
        cutLengthMm: Math.round(item.cutLengthMm * 100) / 100,
      })),
    }
  }
}
