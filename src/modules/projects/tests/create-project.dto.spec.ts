import { validate } from 'class-validator'
import { CreateProjectDto } from '../dto/create-project.dto'

describe('CreateProjectDto', () => {
  it('rejects an expected delivery time in the past', async () => {
    const dto = new CreateProjectDto()
    dto.expectedDeliveryAt = new Date(Date.now() - 60_000).toISOString()

    const errors = await validate(dto)

    expect(errors.some((error) => error.property === 'expectedDeliveryAt')).toBe(true)
  })

  it('accepts an expected delivery time in the future', async () => {
    const dto = new CreateProjectDto()
    dto.expectedDeliveryAt = new Date(Date.now() + 60_000).toISOString()

    const errors = await validate(dto)

    expect(errors.some((error) => error.property === 'expectedDeliveryAt')).toBe(false)
  })

  it('allows the optional expected delivery time to be omitted', async () => {
    const dto = new CreateProjectDto()

    const errors = await validate(dto)

    expect(errors.some((error) => error.property === 'expectedDeliveryAt')).toBe(false)
  })
})
