import { ApiProperty } from '@nestjs/swagger'
import { ArrayMinSize, IsArray, IsNumber, IsString, Min } from 'class-validator'

export class ConfirmDepositDto {
  @ApiProperty({
    example: 25000000,
    description: 'Số tiền khách đã chuyển khoản cọc thực tế (VNĐ)',
  })
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Số tiền cọc phải là số hợp lệ, tối đa 2 chữ số thập phân' })
  @Min(0.01, { message: 'Số tiền cọc phải lớn hơn 0' })
  depositPaid: number

  @ApiProperty({
    type: [String],
    example: ['projects/project-uuid/qc/customer-confirmation/evidence.jpg'],
    description: 'Danh sách object key ảnh xác nhận khách đã chốt, lấy từ API upload minh chứng.',
  })
  @IsArray()
  @ArrayMinSize(1, { message: 'Bắt buộc gửi ít nhất một ảnh xác nhận khách chốt làm.' })
  @IsString({ each: true })
  evidenceKeys: string[]
}
