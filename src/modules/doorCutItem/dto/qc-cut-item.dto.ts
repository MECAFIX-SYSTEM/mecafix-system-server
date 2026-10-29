import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { ArrayMinSize, IsArray, IsBoolean, IsNotEmpty, IsString, ValidateIf } from 'class-validator'

export class QcCutItemDto {
  @ApiProperty({ example: true, description: 'true = thanh đạt; false = thanh lỗi, trả thợ cắt cắt lại' })
  @IsBoolean()
  isPassed: boolean

  @ApiPropertyOptional({
    example: 'Thanh dài hơn cut-list 5 mm',
    description: 'Lý do lỗi; bắt buộc nếu isPassed = false',
  })
  @ValidateIf((dto: QcCutItemDto) => !dto.isPassed)
  @IsString()
  @IsNotEmpty({ message: 'failReason không được để trống khi thanh không đạt' })
  failReason?: string

  @ApiPropertyOptional({
    type: [String],
    example: ['projects/project-uuid/qc/cutting/image-uuid.jpg'],
    description:
      'Object key do POST /projects/{id}/qc/evidence?category=cutting trả về; bắt buộc ít nhất 1 key nếu isPassed = false',
  })
  @ValidateIf((dto: QcCutItemDto) => !dto.isPassed)
  @IsArray()
  @ArrayMinSize(1, { message: 'Phải có ít nhất một ảnh minh chứng khi thanh không đạt' })
  @IsNotEmpty({ each: true })
  @IsString({ each: true })
  evidenceKeys?: string[]
}
