import { Type } from 'class-transformer'
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsNumber,
  IsString,
  IsUUID,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator'

export class GlassQcPaneDto {
  @ApiProperty({
    example: 'aa10c5fd-42db-4a12-b110-a9af887c1006',
    description: 'ID tấm kính từ GET /api/v1/glass-orders/projects/{projectId}; backend dùng để xác minh đủ danh sách',
  })
  @IsUUID()
  glassItemId: string

  @ApiProperty({ example: 715, minimum: 0, description: 'Chiều rộng đo thực tế của tấm kính (mm)' })
  @IsNumber()
  @Min(0)
  actualWidthMm: number

  @ApiProperty({ example: 2010, minimum: 0, description: 'Chiều cao đo thực tế của tấm kính (mm)' })
  @IsNumber()
  @Min(0)
  actualHeightMm: number

  @ApiProperty({ example: true, description: 'Kết luận QC của tấm kính sau khi đo và kiểm tra thực tế' })
  @IsBoolean()
  isPassed: boolean

  @ApiPropertyOptional({ example: 'Rộng hơn kích thước đặt 8 mm; bắt buộc nếu tấm kính không đạt' })
  @ValidateIf((pane: GlassQcPaneDto) => !pane.isPassed)
  @IsString()
  @IsNotEmpty()
  failReason?: string

  @ApiPropertyOptional({
    type: [String],
    example: ['projects/project-uuid/qc/glass/image-uuid.jpg'],
    description: 'Object key trả về từ API upload B2; bắt buộc có ít nhất một key nếu tấm kính không đạt',
  })
  @ValidateIf((pane: GlassQcPaneDto) => !pane.isPassed)
  @IsArray()
  @ArrayMinSize(1)
  @IsNotEmpty({ each: true })
  @IsString({ each: true })
  evidenceKeys?: string[]
}

export class GlassQcDoorDto {
  @ApiProperty({
    example: 'e957e094-5eaf-416c-a986-d17ac193939d',
    description: 'ID bộ cửa trong project',
  })
  @IsUUID()
  doorId: string

  @ApiProperty({
    type: [GlassQcPaneDto],
    description: 'Kết quả QC của toàn bộ tấm kính thuộc bộ cửa này; backend đối chiếu đủ ID với danh sách luồng 2',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique((pane: GlassQcPaneDto) => pane.glassItemId)
  @ValidateNested({ each: true })
  @Type(() => GlassQcPaneDto)
  glasses: GlassQcPaneDto[]
}

export class SubmitGlassQcDto {
  @ApiProperty({
    type: [GlassQcDoorDto],
    description:
      'Có thể gửi một phần danh sách project, chỉ gồm các bộ cửa muốn QC ở lần gọi này. Với mỗi bộ cửa được gửi phải gửi đủ toàn bộ tấm kính của bộ đó. Bộ chỉ chuyển DELIVERED khi tất cả kính đạt; bộ không gửi hoặc có kính lỗi vẫn giữ ORDERED.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique((door: GlassQcDoorDto) => door.doorId)
  @ValidateNested({ each: true })
  @Type(() => GlassQcDoorDto)
  doors: GlassQcDoorDto[]
}
