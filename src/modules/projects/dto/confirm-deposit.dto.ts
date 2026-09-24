import { ApiProperty } from '@nestjs/swagger'
import { IsNumber, Min } from 'class-validator'

export class ConfirmDepositDto {
  @ApiProperty({
    example: 25000000,
    description: 'Số tiền khách đã chuyển khoản cọc thực tế (VNĐ)',
  })
  @IsNumber({}, { message: 'Số tiền cọc phải là số hợp lệ' })
  @Min(0, { message: 'Số tiền cọc không được nhỏ hơn 0' })
  depositPaid: number
}
