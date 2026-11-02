import { BadRequestException } from '@nestjs/common'
import { AssignmentDurationDto } from './dto/assignment-duration.dto'

export function getAssignmentDurationMinutes(duration: AssignmentDurationDto): number {
  const { durationHours, durationMinutes } = duration

  if (durationHours === undefined && durationMinutes === undefined) {
    throw new BadRequestException('Phải truyền durationHours hoặc durationMinutes.')
  }
  if (durationHours !== undefined && durationMinutes !== undefined && durationMinutes > 59) {
    throw new BadRequestException('Khi truyền cả giờ và phút, durationMinutes phải từ 0 đến 59.')
  }

  const totalMinutes = (durationHours ?? 0) * 60 + (durationMinutes ?? 0)
  if (totalMinutes < 1 || totalMinutes > 43200) {
    throw new BadRequestException('Thời hạn phải từ 1 phút đến 720 giờ.')
  }

  return totalMinutes
}
