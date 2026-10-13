import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsNumber, IsPositive } from 'class-validator'

export class UpdateProjectUnitPriceDto {
  @ApiProperty({
    example: 2200000,
    description: 'Đơn giá cuối cùng tính theo VNĐ/m² cho riêng dự án này',
  })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'unitPricePerM2 phải là số hợp lệ, tối đa 2 chữ số thập phân' })
  @IsPositive({ message: 'Đơn giá phải lớn hơn 0' })
  unitPricePerM2: number
}
