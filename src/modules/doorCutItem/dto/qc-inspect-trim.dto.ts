import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsString,
  IsUUID,
  ValidateIf,
} from 'class-validator'

/** QC duyệt việc thợ cắt kiểm tra 1 loại cây nhôm (trước khi cắt) */
export class QcInspectTrimDto {
  @ApiProperty({
    example: true,
    description: 'true = kiểm tra của thợ cắt đúng; false = sai/thiếu, trả thợ cắt kiểm lại',
  })
  @IsBoolean()
  isPassed: boolean

  @ApiPropertyOptional({
    example: 'Cây C3303 còn cong đầu nhưng thợ nhập trim 0mm',
    description: 'Bắt buộc nếu isPassed = false',
  })
  @ValidateIf((dto: QcInspectTrimDto) => !dto.isPassed)
  @IsString()
  @IsNotEmpty({ message: 'failReason không được để trống khi không đạt' })
  failReason?: string

  @ApiPropertyOptional({
    type: [String],
    example: ['projects/project-uuid/qc/cutting/image-uuid.jpg'],
    description: 'Object key từ POST /projects/{id}/qc/evidence?category=cutting; bắt buộc ≥ 1 nếu isPassed = false',
  })
  @ValidateIf((dto: QcInspectTrimDto) => !dto.isPassed)
  @IsArray()
  @ArrayMinSize(1, { message: 'Phải có ít nhất một ảnh minh chứng khi không đạt' })
  @IsNotEmpty({ each: true })
  @IsString({ each: true })
  evidenceKeys?: string[]
}

export class BulkQcInspectTrimDto {
  @ApiProperty({
    type: [String],
    description: 'Danh sách ruleId (loại cây) QC duyệt ĐẠT, tối đa 100',
  })
  @IsArray()
  @ArrayMinSize(1, { message: 'Phải có ít nhất một ruleId' })
  @ArrayMaxSize(100, { message: 'Tối đa 100 ruleId mỗi lần' })
  @ArrayUnique({ message: 'ruleIds không được trùng' })
  @IsUUID('all', { each: true, message: 'Mỗi ruleId phải là UUID hợp lệ' })
  ruleIds: string[]
}
