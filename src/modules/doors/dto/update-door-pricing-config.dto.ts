import { ApiPropertyOptional } from '@nestjs/swagger'
import { IsOptional, IsString } from 'class-validator'

export class UpdateDoorPricingConfigDto {
  @ApiPropertyOptional({ example: 'XINGFA_65', description: 'Mã hệ nhôm mới của bộ cửa.' })
  @IsOptional()
  @IsString()
  system?: string

  @ApiPropertyOptional({ example: 'TEMPERED_8MM', description: 'Mã loại kính mới của bộ cửa.' })
  @IsOptional()
  @IsString()
  glassType?: string
}
