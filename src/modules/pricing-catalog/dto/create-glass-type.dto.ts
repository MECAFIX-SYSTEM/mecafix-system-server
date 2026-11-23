import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsBoolean, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, Matches } from 'class-validator'

export class CreateGlassTypeDto {
  @ApiProperty({ example: 'LOW_E_GLASS_6MM', description: 'Mã duy nhất dùng khi chọn loại kính.' })
  @IsString()
  @IsNotEmpty()
  @Matches(/^[A-Z][A-Z0-9_]*$/, { message: 'Mã loại kính chỉ gồm chữ in hoa, số và dấu gạch dưới.' })
  glassType: string

  @ApiProperty({ example: 'Kính Low-E 6mm' })
  @IsString()
  @IsNotEmpty()
  name: string

  @ApiProperty({ example: 1_250_000, description: 'Giá kính trên mỗi m².' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  pricePerM2: number

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean
}
