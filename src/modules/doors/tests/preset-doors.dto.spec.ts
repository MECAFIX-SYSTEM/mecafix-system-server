import { plainToInstance } from 'class-transformer'
import { ValidationError, validate } from 'class-validator'
import { DoorType } from '@prisma/client'
import { PresetDoorsDto } from '../dto/preset-doors.dto'

describe('PresetDoorsDto', () => {
  it('validates panel counts in a split door component list', async () => {
    const dto = plainToInstance(PresetDoorsDto, {
      totalDoors: 1,
      doors: [
        {
          code: 'D1',
          doorType: DoorType.CASEMENT_DOOR,
          variantKey: 'DOOR_SPLIT',
          componentPanels: [
            { position: 'TOP', numPanels: '1' },
            { position: 'BOTTOM', numPanels: 2 },
          ],
        },
      ],
    })

    await expect(validate(dto)).resolves.toHaveLength(0)
  })

  it('rejects a component panel count outside the supported 1-2 range', async () => {
    const dto = plainToInstance(PresetDoorsDto, {
      totalDoors: 1,
      doors: [
        {
          code: 'D1',
          doorType: DoorType.CASEMENT_DOOR,
          variantKey: 'DOOR_SPLIT',
          componentPanels: [{ position: 'BOTTOM', numPanels: 3 }],
        },
      ],
    })

    const errors = await validate(dto)
    const hasMaxError = (validationErrors: ValidationError[]): boolean =>
      validationErrors.some((error) => error.constraints?.max !== undefined || hasMaxError(error.children ?? []))
    expect(hasMaxError(errors)).toBe(true)
  })
})
