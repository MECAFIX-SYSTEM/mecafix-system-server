import { ApiPropertyOptional } from '@nestjs/swagger'
import { AluminumSystem, GlassType } from '@prisma/client'
import { IsEnum, IsOptional } from 'class-validator'

export class UpdateDoorPricingConfigDto {
  @ApiPropertyOptional({ enum: AluminumSystem, description: 'Hệ nhôm mới của bộ cửa.' })
  @IsOptional()
  @IsEnum(AluminumSystem)
  system?: AluminumSystem

  @ApiPropertyOptional({ enum: GlassType, description: 'Loại kính mới của bộ cửa.' })
  @IsOptional()
  @IsEnum(GlassType)
  glassType?: GlassType
}
