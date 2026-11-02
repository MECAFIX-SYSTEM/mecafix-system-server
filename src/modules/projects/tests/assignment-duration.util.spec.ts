import { BadRequestException } from '@nestjs/common'
import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'
import { describe, expect, it } from '@jest/globals'
import { getAssignmentDurationMinutes } from '../assignment-duration.util'
import { AssignFabricatorDto } from '../dto/assign-fabricator.dto'

describe('getAssignmentDurationMinutes', () => {
  it('converts an hours-only assignment duration', () => {
    expect(getAssignmentDurationMinutes({ durationHours: 24 })).toBe(1440)
  })

  it('accepts a duration expressed only in minutes', () => {
    expect(getAssignmentDurationMinutes({ durationMinutes: 45 })).toBe(45)
  })

  it('accepts hours and remaining minutes', () => {
    expect(getAssignmentDurationMinutes({ durationHours: 1, durationMinutes: 30 })).toBe(90)
  })

  it('requires a duration and rejects invalid mixed or out-of-range values', () => {
    expect(() => getAssignmentDurationMinutes({})).toThrow(BadRequestException)
    expect(() => getAssignmentDurationMinutes({ durationHours: 1, durationMinutes: 60 })).toThrow(BadRequestException)
    expect(() => getAssignmentDurationMinutes({ durationHours: 0 })).toThrow(BadRequestException)
    expect(() => getAssignmentDurationMinutes({ durationMinutes: 43201 })).toThrow(BadRequestException)
  })

  it('validates and transforms duration values received from JSON requests', async () => {
    const minutesOnly = plainToInstance(AssignFabricatorDto, {
      fabricatorId: 'e5db1081-c751-4d53-9a9b-fc4709f06f32',
      durationMinutes: '90',
    })
    const hoursAndMinutes = plainToInstance(AssignFabricatorDto, {
      fabricatorId: 'e5db1081-c751-4d53-9a9b-fc4709f06f32',
      durationHours: '1',
      durationMinutes: '30',
    })

    await expect(validate(minutesOnly)).resolves.toHaveLength(0)
    await expect(validate(hoursAndMinutes)).resolves.toHaveLength(0)
    expect(getAssignmentDurationMinutes(minutesOnly)).toBe(90)
    expect(getAssignmentDurationMinutes(hoursAndMinutes)).toBe(90)
  })
})
