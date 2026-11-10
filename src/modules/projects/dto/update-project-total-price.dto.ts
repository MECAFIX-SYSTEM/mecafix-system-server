import { ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsNumber, IsOptional, IsPositive } from 'class-validator'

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
}
