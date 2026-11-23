import { ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsBoolean, IsNumber, IsObject, IsOptional, IsPositive, IsString, Matches, MinLength } from 'class-validator'

export class UpdateAluminumSystemDto {
  @ApiPropertyOptional({ example: 'Xingfa 65 hệ tiêu chuẩn' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string

  @ApiPropertyOptional({ example: 'TEMPERED_8MM' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]*$/)
  defaultGlassType?: string

  @ApiPropertyOptional({ example: 1_750_000, description: 'Giá khung nhôm tham khảo theo m² phủ bì' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  framePricePerM2?: number

  @ApiPropertyOptional({
    description: 'Công thức trừ kích thước theo DoorType và số cánh.',
  })
  @IsOptional()
  @IsObject()
  calculationFormula?: Record<string, unknown>

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean
}
