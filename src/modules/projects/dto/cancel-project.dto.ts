import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsNumber, IsOptional, IsString, Min } from 'class-validator'

export class CancelProjectDto {
  @ApiPropertyOptional({
    description:
      'Số tiền hoàn lại cho khách (VNĐ, 0 <= refundAmount <= depositPaid). Mặc định là 0 nếu khách mất cọc hoặc chưa duyệt cọc.',
    example: 2000000,
    default: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'Số tiền hoàn lại phải là số' })
  @Min(0, { message: 'Số tiền hoàn lại không được âm' })
  refundAmount?: number

  @ApiProperty({
    description: 'Lý do hủy đơn hàng',
    example: 'Khách đổi thiết kế nhà không làm nữa, chấp nhận mất cọc',
  })
  @IsString({ message: 'Lý do hủy đơn phải là chuỗi ký tự' })
  cancelReason: string
}
