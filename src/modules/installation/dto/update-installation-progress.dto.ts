import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsArray, IsInt, IsNotEmpty, IsOptional, IsString, Min, ValidateNested } from 'class-validator'
import { Type } from 'class-transformer'

export class InstallationProgressEvidenceDto {
  @ApiProperty({
    example: 'https://s3.ap-southeast-1.amazonaws.com/mecafix/site-frame-nivo.jpg',
    description: 'Ảnh dựng khung bao và kiểm tra độ cân bằng bằng máy Nivo (laser)',
  })
  @IsString({ message: 'Đường dẫn ảnh khung và nivo phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Bắt buộc phải có ảnh dựng khung bao và kiểm tra Nivo' })
  frameAndNivoImage: string

  @ApiProperty({
    example: 'https://s3.ap-southeast-1.amazonaws.com/mecafix/site-foam.jpg',
    description: 'Ảnh chụp sau khi bơm đầy keo bọt nở (Foam) khe hở tường và khung bao',
  })
  @IsString({ message: 'Đường dẫn ảnh keo bọt phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Bắt buộc phải có ảnh bơm keo bọt nở' })
  foamSealingImage: string

  @ApiProperty({
    example: 'https://s3.ap-southeast-1.amazonaws.com/mecafix/site-silicone.jpg',
    description: 'Ảnh chụp đường đi keo Silicone chống thấm mặt ngoài/mặt trong hoàn thiện',
  })
  @IsString({ message: 'Đường dẫn ảnh keo silicone phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Bắt buộc phải có ảnh đi keo silicone hoàn thiện' })
  siliconeFinishingImage: string

  @ApiPropertyOptional({
    example: ['https://s3.ap-southeast-1.amazonaws.com/mecafix/extra-progress.jpg'],
    description: 'Danh sách ảnh bổ sung các hạng mục phát sinh khác (nếu có)',
    type: [String],
  })
  @IsOptional()
  @IsArray({ message: 'Ảnh bổ sung phải là một danh sách chuỗi' })
  @IsString({ each: true, message: 'Đường dẫn ảnh bổ sung phải là chuỗi ký tự' })
  additionalImages?: string[]
}

export class UpdateInstallationProgressDto {
  @ApiPropertyOptional({
    example: 2,
    description: 'Số lượng bộ cửa đã thi công xong trong ca làm việc',
  })
  @IsOptional()
  @IsInt({ message: 'Số lượng hoàn thành phải là số nguyên' })
  @Min(0, { message: 'Số lượng hoàn thành không được âm' })
  completedQuota?: number

  @ApiProperty({
    description: 'Object chứa chi tiết các góc chụp tiến độ theo từng giai đoạn thi công',
    type: InstallationProgressEvidenceDto,
  })
  @ValidateNested()
  @Type(() => InstallationProgressEvidenceDto)
  @IsNotEmpty({ message: 'Cần cung cấp đầy đủ các góc chụp ảnh tiến độ thi công' })
  progressImages: InstallationProgressEvidenceDto

  @ApiPropertyOptional({
    example: 'Đã hoàn thành lắp đặt khung và bơm keo cho cửa D1, D2',
    description: 'Ghi chú nhanh của thợ tại công trình',
  })
  @IsOptional()
  @IsString()
  note?: string
}
