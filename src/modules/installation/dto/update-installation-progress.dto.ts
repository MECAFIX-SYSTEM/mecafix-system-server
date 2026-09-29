import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsArray, IsInt, IsOptional, IsString, Min } from 'class-validator'

export class UpdateInstallationProgressDto {
  @ApiPropertyOptional({
    example: 2,
    description: 'Số lượng bộ cửa đã thi công xong trong ca làm việc',
  })
  @IsOptional()
  @IsInt({ message: 'Số lượng hoàn thành phải là số nguyên' })
  @Min(0, { message: 'Số lượng hoàn thành không được âm' })
  completedQuota?: number

  @ApiPropertyOptional({
    example: [
      'https://s3.ap-southeast-1.amazonaws.com/mecafix/site-foam-door1.jpg',
      'https://s3.ap-southeast-1.amazonaws.com/mecafix/site-silicone-door1.jpg',
    ],
    description: 'Danh sách ảnh mới chụp tại hiện trường (keo bọt, silicone, cân nivo...)',
    type: [String],
  })
  @IsOptional()
  @IsArray({ message: 'Danh sách ảnh phải là mảng chuỗi URL' })
  @IsString({ each: true, message: 'Đường dẫn ảnh phải là chuỗi' })
  newProgressImages?: string[]

  @ApiPropertyOptional({
    example: 'Đã bắn keo bọt và nêm chặt khung bao cửa D1, D2',
    description: 'Ghi chú nhanh của thợ tại công trình',
  })
  @IsOptional()
  @IsString()
  note?: string
}
