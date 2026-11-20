import { ApiPropertyOptional } from '@nestjs/swagger'
import { GlassType } from '@prisma/client'
import { Type } from 'class-transformer'
import { IsBoolean, IsEnum, IsNumber, IsObject, IsOptional, IsPositive, IsString, MinLength } from 'class-validator'

export class UpdateAluminumSystemDto {
  @ApiPropertyOptional({ example: 'Xingfa 65 hệ tiêu chuẩn' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string

  @ApiPropertyOptional({ enum: GlassType })
  @IsOptional()
  @IsEnum(GlassType)
  defaultGlassType?: GlassType

  @ApiPropertyOptional({ example: 1_750_000, description: 'Giá khung nhôm tham khảo theo m² phủ bì' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  framePricePerM2?: number

  @ApiPropertyOptional({
    description: 'Công thức trừ kích thước theo DoorType và số cánh; phải được xác nhận theo hệ nhôm thực tế.',
  })
  @IsOptional()
  @IsObject()
  calculationFormula?: Record<string, unknown>

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  formulaVerified?: boolean

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isSamplePrice?: boolean

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean
}
