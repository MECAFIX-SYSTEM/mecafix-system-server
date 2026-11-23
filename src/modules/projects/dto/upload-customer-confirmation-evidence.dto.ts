import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsNumber, Min } from 'class-validator'

export class UploadCustomerConfirmationEvidenceDto {
  @ApiProperty({
    example: 25000000,
    description: 'Số tiền khách đã chuyển khoản cọc thực tế (VNĐ)',
  })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Số tiền cọc phải là số hợp lệ, tối đa 2 chữ số thập phân' })
  @Min(0.01, { message: 'Số tiền cọc phải lớn hơn 0' })
  depositPaid: number
}
