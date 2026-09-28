import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import {
  IsString,
  IsNotEmpty,
  IsEnum,
  IsNumber,
  IsPositive,
  IsOptional,
  Min,
  Max,
  ValidateNested,
} from 'class-validator'
import { Type } from 'class-transformer'
import { DoorType, AluminumSystem, GlassType } from '@prisma/client'

export class CustomDeductionDto {
  @ApiPropertyOptional({ example: 80, description: 'Số mm trừ chiều rộng cánh' })
  @IsNumber()
  @IsOptional()
  doorWidthDeduction?: number

  @ApiPropertyOptional({ example: 45, description: 'Số mm trừ chiều cao cánh' })
  @IsNumber()
  @IsOptional()
  doorHeightDeduction?: number

  @ApiPropertyOptional({ example: 145, description: 'Số mm trừ kính từ cánh (hoặc từ phủ bì với Fix)' })
  @IsNumber()
  @IsOptional()
  glassWidthDeduction?: number

  @ApiPropertyOptional({ example: 145, description: 'Số mm trừ kính từ chiều cao cánh' })
  @IsNumber()
  @IsOptional()
  glassHeightDeduction?: number
}

export class CreateDoorDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d', description: 'ID của công trình' })
  @IsString()
  @IsNotEmpty({ message: 'projectId không được để trống' })
  projectId: string

  @ApiProperty({ example: 'D1', description: 'Ký hiệu bộ cửa (D1, D2, W1, FIX1...)' })
  @IsString()
  @IsNotEmpty({ message: 'Mã bộ cửa không được để trống' })
  code: string

  @ApiProperty({ enum: DoorType, example: DoorType.CASEMENT_DOOR, description: 'Loại cửa' })
  @IsEnum(DoorType)
  @IsNotEmpty()
  doorType: DoorType

  @ApiPropertyOptional({ example: 1, default: 1, description: 'Số cánh của cửa (1 hoặc 2)' })
  @IsNumber()
  @IsOptional()
  @Min(0)
  @Max(4)
  numPanels?: number

  @ApiProperty({ enum: AluminumSystem, default: AluminumSystem.XINGFA_55, description: 'Hệ nhôm sử dụng' })
  @IsEnum(AluminumSystem)
  @IsNotEmpty()
  system: AluminumSystem

  @ApiProperty({ example: 900, description: 'Kích thước phủ bì chiều rộng (W) tính bằng mm' })
  @IsNumber()
  @IsPositive({ message: 'Chiều rộng phải là số dương' })
  rawWidth: number

  @ApiProperty({ example: 2200, description: 'Kích thước phủ bì chiều cao (H) tính bằng mm' })
  @IsNumber()
  @IsPositive({ message: 'Chiều cao phải là số dương' })
  rawHeight: number

  @ApiPropertyOptional({ example: 1, default: 1, description: 'Số lượng bộ cửa giống nhau' })
  @IsNumber()
  @IsOptional()
  @Min(1)
  quantity?: number

  @ApiProperty({ enum: GlassType, default: GlassType.TEMPERED_8MM, description: 'Quy cách kính' })
  @IsEnum(GlassType)
  @IsNotEmpty()
  glassType: GlassType

  @ApiPropertyOptional({ example: 'Tường trát nghiêng 5mm, lấy theo mép ngoài', description: 'Ghi chú hiện trường' })
  @IsString()
  @IsOptional()
  wallNotes?: string

  @ApiPropertyOptional({
    description: 'Tùy biến số đo trừ hèm (Nếu không truyền, mặc định lấy công thức Khung Bao 65 của xưởng)',
    type: CustomDeductionDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => CustomDeductionDto)
  customDeductions?: CustomDeductionDto
}
