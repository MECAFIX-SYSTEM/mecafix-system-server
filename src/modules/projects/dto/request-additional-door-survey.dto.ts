import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsDateString, IsNotEmpty, IsOptional, IsString } from 'class-validator'
import { AssignmentDurationDto } from './assignment-duration.dto'

export class RequestAdditionalDoorSurveyDto extends AssignmentDurationDto {
  @ApiProperty({
    example: 'uuid-tho-do-khao-sat',
    description: 'ID tài khoản thợ đo được giao khảo sát bổ sung.',
  })
  @IsString()
  @IsNotEmpty()
  surveyorId: string

  @ApiPropertyOptional({
    example: '2026-11-26T08:00:00+07:00',
    description:
      'Giờ bắt đầu dự kiến của task khảo sát bổ sung (ISO 8601 kèm múi giờ), không được ở quá khứ. Bỏ trống = bắt đầu ngay. dueAt = plannedStartAt + thời hạn.',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  plannedStartAt?: string
}
