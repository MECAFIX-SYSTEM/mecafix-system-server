import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { DiscountType } from '@prisma/client'
import { Type } from 'class-transformer'
import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, MaxLength } from 'class-validator'

export class ApplyProjectDiscountDto {
  @ApiProperty({
    enum: DiscountType,
    example: DiscountType.PERCENTAGE,
    description: 'Hình thức giảm giá: PERCENTAGE (%) hoặc FIXED_AMOUNT (tiền mặt VNĐ)',
  })
  @IsEnum(DiscountType, { message: 'discountType phải là PERCENTAGE hoặc FIXED_AMOUNT' })
  @IsNotEmpty({ message: 'Vui lòng chọn hình thức giảm giá' })
  discountType: DiscountType

  @ApiProperty({
    example: 5,
    description: 'Giá trị giảm. Nếu là PERCENTAGE thì từ 0.01 đến 100. Nếu là FIXED_AMOUNT thì số tiền VNĐ.',
  })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'discountValue phải là số hợp lệ' })
  @IsPositive({ message: 'Giá trị giảm giá phải lớn hơn 0' })
  discountValue: number

  @ApiPropertyOptional({
    example: 'Khách hàng thân thiết làm toàn bộ biệt thự',
    description: 'Lý do áp dụng khuyến mãi / chiết khấu',
  })
  @IsOptional()
  @IsString({ message: 'discountReason phải là chuỗi ký tự' })
  @MaxLength(255, { message: 'Lý do giảm giá tối đa 255 ký tự' })
  discountReason?: string

  @ApiPropertyOptional({
    example: 'Chủ xưởng duyệt bớt số lẻ chốt cọc',
    description: 'Ghi chú thêm về khuyến mãi',
  })
  @IsOptional()
  @IsString({ message: 'discountNote phải là chuỗi ký tự' })
  @MaxLength(1000, { message: 'Ghi chú tối đa 1000 ký tự' })
  discountNote?: string
}
