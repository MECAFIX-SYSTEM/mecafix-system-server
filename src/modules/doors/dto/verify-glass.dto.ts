import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMinSize,
  IsArray,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  ValidateNested,
} from 'class-validator'

export class ComponentGlassMeasurementDto {
  @ApiProperty({ example: 'TOP', description: 'Vị trí khoang theo danh sách khoang đã khảo sát' })
  @IsString()
  @IsNotEmpty()
  position: string

  @ApiProperty({ example: 1128, description: 'Chiều rộng kính thực tế của khoang (mm)' })
  @Type(() => Number)
  @IsNumber()
  @IsPositive()
  glassActualW: number

  @ApiProperty({ example: 728, description: 'Chiều cao kính thực tế của khoang (mm)' })
  @Type(() => Number)
  @IsNumber()
  @IsPositive()
  glassActualH: number
}

export class VerifyGlassDto {
  @ApiPropertyOptional({
    example: 675,
    description: 'Cửa một khoang: kích thước lọt lòng rộng (W) thực tế sau khi ép khung (mm)',
  })
  @IsOptional()
  @IsNumber()
  @IsPositive()
  glassActualW?: number

  @ApiPropertyOptional({
    example: 2010,
    description: 'Cửa một khoang: kích thước lọt lòng cao (H) thực tế sau khi ép khung (mm)',
  })
  @IsOptional()
  @IsNumber()
  @IsPositive()
  glassActualH?: number

  @ApiPropertyOptional({
    type: [ComponentGlassMeasurementDto],
    description: 'Cửa chia đố: nhập kích thước kính thực tế riêng cho từng position đã khảo sát',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ComponentGlassMeasurementDto)
  componentGlassMeasurements?: ComponentGlassMeasurementDto[]
}
