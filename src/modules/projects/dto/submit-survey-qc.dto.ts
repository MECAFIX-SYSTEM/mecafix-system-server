import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsArray, IsBoolean, IsNotEmpty, IsObject, IsOptional, IsString, ValidateIf } from 'class-validator'

export class SubmitSurveyQcDto {
  @ApiProperty({ example: true, description: 'Kết quả kiểm tra số đo của bộ cửa' })
  @IsBoolean()
  isPassed: boolean

  @ApiPropertyOptional({
    example: { dimensionsMatchOpening: true, componentMeasurementsComplete: true },
    description: 'Các hạng mục QC đã kiểm tra',
  })
  @IsOptional()
  @IsObject()
  checkItems?: Record<string, boolean | number | string>

  @ApiPropertyOptional({
    example: 'Chiều rộng khoang BOTTOM chưa chính xác',
    description: 'Bắt buộc nếu isPassed=false',
  })
  @ValidateIf((dto: SubmitSurveyQcDto) => !dto.isPassed)
  @IsString()
  @IsNotEmpty()
  failReason?: string

  @ApiPropertyOptional({
    type: [String],
    example: ['projects/project-uuid/qc/survey/image-uuid.jpg'],
    description: 'Object keys ảnh minh chứng nếu có',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  evidenceKeys?: string[]
}
