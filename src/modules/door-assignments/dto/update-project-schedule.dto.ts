import { ApiPropertyOptional } from '@nestjs/swagger'
import { IsDateString, IsOptional } from 'class-validator'

export class UpdateProjectScheduleDto {
  @ApiPropertyOptional({
    example: '2026-11-25T09:00:00+07:00',
    description: 'Ngày hẹn đo (ISO 8601 kèm múi giờ). Không sớm hơn ngày tạo dự án.',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  surveyScheduledAt?: string

  @ApiPropertyOptional({
    example: '2026-12-05T08:00:00+07:00',
    description: 'Ngày hẹn thi công. Phải sau ngày hẹn đo.',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  installScheduledAt?: string

  @ApiPropertyOptional({
    example: '2026-12-12T17:00:00+07:00',
    description: 'Ngày bàn giao (chính là Project.expectedDeliveryAt). Phải sau ngày hẹn thi công.',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  expectedDeliveryAt?: string
}
