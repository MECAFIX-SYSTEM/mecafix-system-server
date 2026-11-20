import { ApiPropertyOptional } from '@nestjs/swagger'
import { DiscountType } from '@prisma/client'
import { Type } from 'class-transformer'
import { IsDateString, IsEnum, IsInt, IsOptional, IsString, Min } from 'class-validator'

export class QueryProjectDiscountsDto {
  @ApiPropertyOptional({
    example: '2026-11-01',
    description: 'Ngày bắt đầu áp dụng khuyến mãi (YYYY-MM-DD hoặc ISO)',
  })
  @IsOptional()
  @IsDateString({}, { message: 'startDate phải là định dạng ngày hợp lệ (YYYY-MM-DD)' })
  startDate?: string

  @ApiPropertyOptional({
    example: '2026-11-30',
    description: 'Ngày kết thúc áp dụng khuyến mãi (YYYY-MM-DD hoặc ISO)',
  })
  @IsOptional()
  @IsDateString({}, { message: 'endDate phải là định dạng ngày hợp lệ (YYYY-MM-DD)' })
  endDate?: string

  @ApiPropertyOptional({
    enum: DiscountType,
    description: 'Lọc theo hình thức giảm giá: PERCENTAGE hoặc FIXED_AMOUNT',
  })
  @IsOptional()
  @IsEnum(DiscountType, { message: 'discountType không hợp lệ' })
  discountType?: DiscountType

  @ApiPropertyOptional({
    example: 'Biệt Thự',
    description: 'Tìm kiếm theo tên dự án, mã dự án, tên khách hàng hoặc lý do giảm giá',
  })
  @IsOptional()
  @IsString()
  search?: string

  @ApiPropertyOptional({ example: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1

  @ApiPropertyOptional({ example: 20, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number = 20
}
