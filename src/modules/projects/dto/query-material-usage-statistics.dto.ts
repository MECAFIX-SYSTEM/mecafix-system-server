import { ApiPropertyOptional } from '@nestjs/swagger'
import { Transform, Type } from 'class-transformer'
import { IsBoolean, IsDateString, IsInt, IsOptional, Max, Min } from 'class-validator'

export class QueryMaterialUsageStatisticsDto {
  @ApiPropertyOptional({ example: '2026-01-01T00:00:00.000Z', description: 'Lọc công trình tạo từ ngày (ISO-8601)' })
  @IsOptional()
  @IsDateString()
  fromDate?: string

  @ApiPropertyOptional({ example: '2026-12-31T23:59:59.999Z', description: 'Lọc công trình tạo đến ngày (ISO-8601)' })
  @IsOptional()
  @IsDateString()
  toDate?: string

  @ApiPropertyOptional({
    default: true,
    description: 'Loại trừ các công trình đã hủy (CANCELLED) khỏi thống kê (mặc định: true)',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (value === 'false' || value === false ? false : true))
  @IsBoolean()
  excludeCancelled?: boolean = true

  @ApiPropertyOptional({
    default: 20,
    minimum: 1,
    maximum: 100,
    description: 'Số lượng hạng mục top đầu trả về cho mỗi nhóm thống kê',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  top?: number = 20
}
