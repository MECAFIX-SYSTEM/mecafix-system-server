import { ApiProperty } from '@nestjs/swagger'
import { IsEnum, IsNotEmpty, IsUUID } from 'class-validator'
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

export class UploadQcEvidenceMultipartDto {
  @ApiProperty({
    description: 'ID của dự án (Project ID)',
    example: 'e5db1081-c751-4d53-9aeb-fc4709f06f32',
  })
  @IsUUID('4', { message: 'projectId phải là UUID hợp lệ' })
  projectId: string

  @ApiProperty({
    enum: QcEvidenceCategory,
    example: QcEvidenceCategory.ON_SITE_INSTALLATION,
    description: 'Phân loại bằng chứng ảnh QC (cutting, frame, glass, on-site-installation, final-handover)',
  })
  @IsEnum(QcEvidenceCategory, { message: 'category không hợp lệ' })
  category: QcEvidenceCategory
}

export class GetQcEvidenceUrlQueryDto {
  @ApiProperty({
    description: 'ID của dự án (Project ID)',
    example: 'e5db1081-c751-4d53-9aeb-fc4709f06f32',
  })
  @IsUUID('4', { message: 'projectId phải là UUID hợp lệ' })
  projectId: string

  @ApiProperty({
    description: 'Object key của ảnh trong bucket B2',
    example: 'projects/e5db1081-c751-4d53-9aeb-fc4709f06f32/qc/on-site-installation/uuid.jpg',
  })
  @IsNotEmpty({ message: 'key không được để trống' })
  key: string
}
