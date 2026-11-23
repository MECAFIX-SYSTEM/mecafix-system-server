import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsBoolean, IsNotEmpty, IsNumber, IsObject, IsOptional, IsPositive, IsString, Matches } from 'class-validator'

export class CreateAluminumSystemDto {
  @ApiProperty({ example: 'XINGFA_100', description: 'Mã duy nhất dùng khi chọn hệ nhôm ở cửa.' })
  @IsString()
  @IsNotEmpty()
  @Matches(/^[A-Z][A-Z0-9_]*$/, { message: 'Mã hệ nhôm chỉ gồm chữ in hoa, số và dấu gạch dưới.' })
  system: string

  @ApiProperty({ example: 'Xingfa 100' })
  @IsString()
  @IsNotEmpty()
  name: string

  @ApiProperty({ example: 'TEMPERED_8MM', description: 'Mã loại kính mặc định đã có trong catalog.' })
  @IsString()
  @IsNotEmpty()
  @Matches(/^[A-Z][A-Z0-9_]*$/)
  defaultGlassType: string

  @ApiProperty({ example: 2_100_000, description: 'Giá khung nhôm trên mỗi m² phủ bì.' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  framePricePerM2: number

  @ApiProperty({
    description: 'Công thức kích thước gồm casementDoor/casementWindow và fixedWindow.',
  })
  @IsObject()
  calculationFormula: Record<string, unknown>

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean
}
