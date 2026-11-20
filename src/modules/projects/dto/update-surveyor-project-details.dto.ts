import { ApiPropertyOptional } from '@nestjs/swagger'
import { IsDateString, IsOptional, IsString, MaxLength } from 'class-validator'

export class UpdateSurveyorProjectDetailsDto {
  @ApiPropertyOptional({ example: 'Đen nhám', description: 'Màu nhôm mặc định của công trình.' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  aluminumColor?: string

  @ApiPropertyOptional({
    example: '2026-12-15T17:00:00+07:00',
    description: 'Ngày giờ bàn giao dự kiến, ISO 8601 kèm múi giờ.',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  expectedDeliveryAt?: string
}
