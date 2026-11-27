import { ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsDateString, IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator'

export enum ProfileUsageSortBy {
  STOCK_BARS = 'STOCK_BARS',
  PIECES = 'PIECES',
  PROJECTS = 'PROJECTS',
}

export class ProfileUsageStatisticsQueryDto {
  @ApiPropertyOptional({
    enum: ProfileUsageSortBy,
    default: ProfileUsageSortBy.STOCK_BARS,
    description:
      'Tiêu chí xếp hạng: STOCK_BARS (số cây nguyên xuất kho), PIECES (số thanh cắt), PROJECTS (số dự án dùng)',
  })
  @IsOptional()
  @IsEnum(ProfileUsageSortBy, { message: 'sortBy phải là STOCK_BARS, PIECES hoặc PROJECTS' })
  sortBy?: ProfileUsageSortBy = ProfileUsageSortBy.STOCK_BARS

  @ApiPropertyOptional({ example: 10, default: 20, description: 'Số loại cây trả về (1-100)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20

  @ApiPropertyOptional({ example: '2026-11-01', description: 'Chỉ tính dự án chốt sản xuất từ ngày này' })
  @IsOptional()
  @IsDateString({}, { message: 'startDate phải là định dạng ngày hợp lệ (YYYY-MM-DD)' })
  startDate?: string

  @ApiPropertyOptional({ example: '2026-11-30', description: 'Chỉ tính dự án chốt sản xuất đến ngày này' })
  @IsOptional()
  @IsDateString({}, { message: 'endDate phải là định dạng ngày hợp lệ (YYYY-MM-DD)' })
  endDate?: string
}
