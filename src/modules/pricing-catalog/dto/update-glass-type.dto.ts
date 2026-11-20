import { ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsBoolean, IsNumber, IsOptional, IsPositive } from 'class-validator'

export class UpdateGlassTypeDto {
  @ApiPropertyOptional({ example: 880_000, description: 'Giá kính theo m² diện tích kính' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  pricePerM2?: number

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isSamplePrice?: boolean

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean
}
