import { ApiPropertyOptional } from '@nestjs/swagger'
import { IsDateString, IsOptional } from 'class-validator'

export class DiscountStatisticsQueryDto {
  @ApiPropertyOptional({
    example: '2026-01-01',
    description: 'Ngày bắt đầu thống kê (YYYY-MM-DD hoặc ISO string)',
  })
  @IsOptional()
  @IsDateString({}, { message: 'startDate phải là định dạng ngày hợp lệ (YYYY-MM-DD)' })
  startDate?: string

  @ApiPropertyOptional({
    example: '2026-12-31',
    description: 'Ngày kết thúc thống kê (YYYY-MM-DD hoặc ISO string)',
  })
  @IsOptional()
  @IsDateString({}, { message: 'endDate phải là định dạng ngày hợp lệ (YYYY-MM-DD)' })
  endDate?: string
}
