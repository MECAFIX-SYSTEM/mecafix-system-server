import { ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsNumber, IsOptional, IsPositive, IsString, MaxLength } from 'class-validator'

export class UpdateProjectTotalPriceDto {
  @ApiPropertyOptional({
    example: 5700000,
    description: 'Tổng giá tiền báo giá cuối cùng của công trình (VNĐ). Chủ xưởng có thể chỉnh sửa con số này.',
  })
  @Type(() => Number)
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'totalPrice phải là số hợp lệ, tối đa 2 chữ số thập phân' })
  @IsPositive({ message: 'Tổng giá tiền phải lớn hơn 0' })
  totalPrice?: number

  @ApiPropertyOptional({
    example: 5700000,
    description: 'Tổng giá tiền báo giá cuối cùng (VNĐ) - alias của totalPrice',
  })
  @Type(() => Number)
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'totalQuoted phải là số hợp lệ, tối đa 2 chữ số thập phân' })
  @IsPositive({ message: 'Tổng giá tiền phải lớn hơn 0' })
  totalQuoted?: number

  @ApiPropertyOptional({
    example: 'Chủ xưởng thương lượng chốt tròn số hợp đồng',
    description: 'Lý do điều chỉnh tổng giá tiền (phục vụ quản lý và thống kê khuyến mãi)',
  })
  @IsOptional()
  @IsString({ message: 'reason phải là chuỗi ký tự' })
  @MaxLength(255, { message: 'Lý do tối đa 255 ký tự' })
  reason?: string

  @ApiPropertyOptional({
    example: 'Ghi chú duyệt giảm giá',
    description: 'Ghi chú bổ sung',
  })
  @IsOptional()
  @IsString({ message: 'note phải là chuỗi ký tự' })
  @MaxLength(1000, { message: 'Ghi chú tối đa 1000 ký tự' })
  note?: string
}
