import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsNotEmpty, IsOptional, IsString, IsUUID, IsArray } from 'class-validator'

export class CreateWarrantyTicketDto {
  @ApiProperty({
    example: 'd3b07384-d113-4607-b286-6593a2eb9cf5',
    description: 'ID bộ cửa phát sinh sự cố bảo hành',
  })
  @IsUUID('4', { message: 'ID cửa phải là định dạng UUID' })
  @IsNotEmpty({ message: 'ID cửa không được để trống' })
  doorId: string

  @ApiProperty({
    example: 'c2f770bb-7354-4407-bd23-b4d15dd6b42a',
    description: 'ID thợ thi công được phân công đến sửa chữa sự cố',
  })
  @IsUUID('4', { message: 'ID thợ phải là định dạng UUID' })
  @IsNotEmpty({ message: 'ID thợ không được để trống' })
  assignedToId: string

  @ApiProperty({
    example: 'Chủ nhà báo cửa phòng ngủ bị xệ cánh cọ nền, góc dưới rò rỉ nước khi mưa lớn',
    description: 'Mô tả chi tiết hiện tượng lỗi/sự cố của khách hàng',
  })
  @IsString({ message: 'Mô tả sự cố phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Mô tả sự cố không được để trống' })
  issueDescription: string

  @ApiPropertyOptional({
    example: ['https://images.unsplash.com/photo-1581092160607-ee22621dd758'],
    description: 'Ảnh hoặc video khách hàng gửi về sự cố',
    type: [String],
  })
  @IsOptional()
  @IsArray({ message: 'Danh sách ảnh phải là mảng chuỗi URL' })
  @IsString({ each: true, message: 'Đường dẫn ảnh phải là chuỗi' })
  evidenceImages?: string[]
}
