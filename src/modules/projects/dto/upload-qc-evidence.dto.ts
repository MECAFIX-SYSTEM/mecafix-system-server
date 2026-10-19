import { ApiProperty } from '@nestjs/swagger'
import { IsEnum } from 'class-validator'
import { QcEvidenceCategory } from './qc-evidence-category.enum'

export class UploadQcEvidenceDto {
  @ApiProperty({
    enum: QcEvidenceCategory,
    example: QcEvidenceCategory.CUTTING,
    description: 'Phân loại bằng chứng ảnh để backend lưu vào đúng thư mục trong bucket B2',
  })
  @IsEnum(QcEvidenceCategory)
  category: QcEvidenceCategory
}
