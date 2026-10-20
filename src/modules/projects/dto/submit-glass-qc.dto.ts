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
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator'

export class GlassQcItemDto {
  @ApiProperty({
    example: 'GLASS-01',
    description: 'Mã/tên tấm kính theo danh sách kính của luồng 2 để xác định tấm đang kiểm tra',
  })
  @IsString()
  @IsNotEmpty()
  glassRef: string

  @ApiProperty({ example: 780, minimum: 0, description: 'Chiều rộng kính theo đơn đặt/kết quả luồng 2 (mm)' })
  @IsNumber()
  @Min(0)
  expectedWidthMm: number

  @ApiProperty({ example: 1420, minimum: 0, description: 'Chiều cao kính theo đơn đặt/kết quả luồng 2 (mm)' })
  @IsNumber()
  @Min(0)
  expectedHeightMm: number

  @ApiProperty({ example: 780, minimum: 0, description: 'Chiều rộng đo thực tế (mm)' })
  @IsNumber()
  @Min(0)
  actualWidthMm: number

  @ApiProperty({ example: 1420, minimum: 0, description: 'Chiều cao đo thực tế (mm)' })
  @IsNumber()
  @Min(0)
  actualHeightMm: number

  @ApiProperty({ example: true, description: 'Kết luận kiểm tra tấm kính này' })
  @IsBoolean()
  isPassed: boolean

  @ApiPropertyOptional({ example: 'Chiều cao kính lớn hơn kích thước đặt 8 mm; bắt buộc nếu không đạt' })
  @ValidateIf((item: GlassQcItemDto) => !item.isPassed)
  @IsString()
  @IsNotEmpty()
  failReason?: string

  @ApiPropertyOptional({
    type: [String],
    example: ['projects/project-uuid/qc/glass/image-uuid.jpg'],
    description: 'Object key do API upload ảnh trả về; bắt buộc có ít nhất một key nếu tấm kính không đạt',
  })
  @ValidateIf((item: GlassQcItemDto) => !item.isPassed)
  @IsArray()
  @ArrayMinSize(1)
  @IsNotEmpty({ each: true })
  @IsString({ each: true })
  evidenceKeys?: string[]
}

export class SubmitGlassQcDto {
  @ApiProperty({
    example: true,
    description: 'QC xác nhận đã kiểm tra toàn bộ danh sách kính của project trong kết quả luồng 2',
  })
  @IsBoolean()
  allItemsInspected: boolean

  @ApiProperty({
    type: [GlassQcItemDto],
    description:
      'Các tấm kính đã kiểm tra. Nếu có bất kỳ tấm nào không đạt, toàn bộ đơn kính vẫn ở ORDERED để chờ nhà cung cấp giao lại và QC kiểm tra lại.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique((item: GlassQcItemDto) => item.glassRef)
  @ValidateNested({ each: true })
  @Type(() => GlassQcItemDto)
  items: GlassQcItemDto[]
}
