import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsArray, IsNotEmpty, IsOptional, IsString } from 'class-validator'

export class ResolveWarrantyTicketDto {
  @ApiProperty({
    example: [
      'https://images.unsplash.com/photo-1504307651254-35680f356dfd',
      'https://images.unsplash.com/photo-1581092335397-9583fe92d232',
    ],
    description: 'Ảnh chụp hiện trường sau khi đã cân chỉnh bản lề / bắn lại silicone',
    type: [String],
  })
  @IsArray({ message: 'Danh sách ảnh minh chứng phải là mảng chuỗi URL' })
  @IsString({ each: true, message: 'Đường dẫn ảnh phải là chuỗi' })
  @IsNotEmpty({ message: 'Bắt buộc tải lên ít nhất một ảnh minh chứng đã khắc phục' })
  resolutionImages: string[]

  @ApiPropertyOptional({
    example: 'Đã siết lại ốc bản lề 4D nâng cánh lên 3mm, cạo bỏ đường keo cũ và đi lại silicone chống thấm',
    description: 'Ghi chú kỹ thuật thợ xử lý tại hiện trường',
  })
  @IsOptional()
  @IsString()
  resolutionNote?: string
}
