import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsNotEmptyObject,
  IsObject,
  IsString,
  ValidateIf,
} from 'class-validator'

export class SubmitWorkshopQcDto {
  @ApiProperty({ example: true, description: 'Kết quả kiểm tra thực tế của QC' })
  @IsBoolean()
  isPassed: boolean

  @ApiProperty({
    example: { measurementsMatchCutList: true, allRequiredPiecesChecked: true },
    description: 'Các hạng mục đã kiểm tra; cấu trúc do ứng dụng nghiệp vụ quy định',
  })
  @IsObject()
  @IsNotEmptyObject()
  checkItems: Record<string, boolean | number | string>

  @ApiPropertyOptional({
    type: [String],
    example: ['projects/project-uuid/qc/cutting/image-uuid.jpg'],
    description: 'Object key do POST /projects/{id}/qc/evidence trả về; bắt buộc có ít nhất một key nếu không đạt',
  })
  @ValidateIf((dto: SubmitWorkshopQcDto) => !dto.isPassed)
  @IsArray()
  @ArrayMinSize(1)
  @IsNotEmpty({ each: true })
  @IsString({ each: true })
  evidenceKeys?: string[]

  @ApiPropertyOptional({
    example: 'Một số thanh nhôm dài hơn kích thước trong cut-list',
    description: 'Lý do không đạt; bắt buộc nếu isPassed=false',
  })
  @ValidateIf((dto: SubmitWorkshopQcDto) => !dto.isPassed)
  @IsString()
  @IsNotEmpty()
  failReason?: string
}
