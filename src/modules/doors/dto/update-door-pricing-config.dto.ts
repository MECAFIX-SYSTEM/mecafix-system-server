import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsArray, IsInt, IsOptional, IsString, Max, Min, ValidateNested } from 'class-validator'

export class UpdateDoorComponentPanelsDto {
  @ApiProperty({ example: 'BOTTOM' })
  @IsString()
  position: string

  @ApiProperty({ example: 2, minimum: 1, maximum: 2 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2)
  numPanels: number
}

export class UpdateDoorPricingConfigDto {
  @ApiPropertyOptional({
    example: 'Đen nhám',
    description: 'Màu nhôm riêng cho bộ cửa; gửi chuỗi rỗng để xóa màu riêng và dùng màu mặc định của project.',
  })
  @IsOptional()
  @IsString()
  aluminumColor?: string

  @ApiPropertyOptional({ example: 'XINGFA_65', description: 'Mã hệ nhôm mới của bộ cửa.' })
  @IsOptional()
  @IsString()
  system?: string

  @ApiPropertyOptional({ example: 'TEMPERED_8MM', description: 'Mã loại kính mới của bộ cửa.' })
  @IsOptional()
  @IsString()
  glassType?: string

  @ApiPropertyOptional({
    example: 'DOOR_2P_IN_TRANSOM_FIX',
    description: 'Mã biến thể mới. Đổi biến thể sẽ xóa số đo cũ và đưa project về SURVEYING để đo/QC lại.',
  })
  @IsOptional()
  @IsString()
  variantKey?: string

  @ApiPropertyOptional({
    example: 2,
    description: 'Số cánh cho biến thể cửa đơn không chia đố.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2)
  numPanels?: number

  @ApiPropertyOptional({
    type: [UpdateDoorComponentPanelsDto],
    description: 'Số cánh theo từng component mở cho biến thể chia đố.',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateDoorComponentPanelsDto)
  componentPanels?: UpdateDoorComponentPanelsDto[]
}
