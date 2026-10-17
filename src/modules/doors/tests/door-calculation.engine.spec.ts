import { AluminumSystem, DoorType } from '@prisma/client'
import { describe, expect, it } from '@jest/globals'
import { DoorCalculationEngine } from '../door-calculation.engine'

describe('DoorCalculationEngine - Xingfa 65', () => {
  it('tính cửa đi 1 cánh: phủ bì trừ 80/45, cánh trừ kính 145', () => {
    const result = DoorCalculationEngine.calculate(DoorType.CASEMENT_DOOR, AluminumSystem.XINGFA_65, 940, 2200, 1)

    expect(result).toMatchObject({
      sashWidth: 860,
      sashHeight: 2155,
      glassWidthTheory: 715,
      glassHeightTheory: 2010,
    })
  })

  it('tính cửa đi 2 cánh: phủ bì ngang trừ 86mm rồi trừ kính 145mm', () => {
    const result = DoorCalculationEngine.calculate(DoorType.CASEMENT_DOOR, AluminumSystem.XINGFA_65, 1860, 2200, 2)

    expect(result).toMatchObject({
      sashWidth: 887,
      sashHeight: 2150,
      glassWidthTheory: 742,
      glassHeightTheory: 2005,
    })
  })

  it('tính cửa sổ 2 cánh: chia đều ngang sau khi trừ 54mm', () => {
    const result = DoorCalculationEngine.calculate(DoorType.CASEMENT_WINDOW, AluminumSystem.XINGFA_65, 1360, 1300, 2)

    expect(result).toMatchObject({
      sashWidth: 653,
      sashHeight: 1252,
      glassWidthTheory: 523,
      glassHeightTheory: 1122,
    })
  })

  it('tính cửa sổ 1 cánh: trừ hèm 48mm và kính 130mm', () => {
    const result = DoorCalculationEngine.calculate(DoorType.CASEMENT_WINDOW, AluminumSystem.XINGFA_65, 610, 1300, 1)

    expect(result).toMatchObject({
      sashWidth: 562,
      sashHeight: 1252,
      glassWidthTheory: 432,
      glassHeightTheory: 1122,
    })
  })

  it('tính vách fix không chia đố: phủ bì trừ 72mm mỗi chiều', () => {
    const result = DoorCalculationEngine.calculate(DoorType.FIXED_WINDOW, AluminumSystem.XINGFA_65, 1360, 400, 0)

    expect(result).toMatchObject({
      glassWidthTheory: 1288,
      glassHeightTheory: 328,
    })
  })
})
