/* eslint-disable @typescript-eslint/no-unsafe-argument */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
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
import { DoorType, AluminumSystem, GlassType, OpeningDirection } from '@prisma/client'

export class CustomDeductionDto {
  @ApiProperty({
    example: 80,
    description: 'Số mm trừ chiều rộng cánh (W - x = Cánh ngang)',
  })
  @IsNumber({}, { message: 'doorWidthDeduction phải là số' })
  @IsNotEmpty({ message: 'doorWidthDeduction không được để trống khi dùng hệ nhôm tùy biến' })
  doorWidthDeduction: number

  @ApiProperty({
    example: 45,
    description: 'Số mm trừ chiều cao cánh (H - y = Cánh cao)',
  })
  @IsNumber({}, { message: 'doorHeightDeduction phải là số' })
  @IsNotEmpty({ message: 'doorHeightDeduction không được để trống khi dùng hệ nhôm tùy biến' })
  doorHeightDeduction: number

  @ApiProperty({
    example: 145,
    description: 'Số mm trừ kính từ cánh (hoặc từ phủ bì với vách Fix)',
  })
  @IsNumber({}, { message: 'glassWidthDeduction phải là số' })
  @IsNotEmpty({ message: 'glassWidthDeduction không được để trống khi dùng hệ nhôm tùy biến' })
  glassWidthDeduction: number

  @ApiPropertyOptional({
    example: 145,
    description: 'Số mm trừ kính từ chiều cao cánh (Nếu để trống sẽ tự lấy bằng glassWidthDeduction)',
  })
  @IsNumber()
  @IsOptional()
  glassHeightDeduction?: number
}

export class CreateDoorDto {
  @ApiProperty({
    example: 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d',
    description: 'ID của công trình',
  })
  @IsString()
  @IsNotEmpty({ message: 'projectId không được để trống' })
  projectId: string

  @ApiProperty({
    example: 'D1',
    description: 'Ký hiệu bộ cửa (D1, D2, W1, FIX1...) trên bản vẽ',
  })
  @IsString()
  @IsNotEmpty({ message: 'Mã bộ cửa (code) không được để trống' })
  code: string

  @ApiProperty({
    enum: DoorType,
    example: DoorType.CASEMENT_DOOR,
    description: 'Loại cửa: CASEMENT_DOOR, CASEMENT_WINDOW, FIXED_WINDOW, SLIDING_DOOR',
  })
  @IsEnum(DoorType, { message: 'doorType không hợp lệ' })
  @IsNotEmpty()
  doorType: DoorType

  @ApiProperty({
    enum: OpeningDirection,
    example: OpeningDirection.LEFT,
    description: 'Hướng mở cửa: FIXED (Không mở được), LEFT (Trái), RIGHT (Phải), UP (Đẩy lên)',
  })
  @IsEnum(OpeningDirection, { message: 'Hướng mở cửa không hợp lệ. Chọn FIXED, LEFT, RIGHT hoặc UP' })
  @IsNotEmpty({ message: 'Hướng mở cửa không được để trống' })
  openingDirection: OpeningDirection

  @ApiPropertyOptional({
    example: 1,
    default: 1,
    description: 'Số cánh: 1 cánh, 2 cánh (hoặc 0 nếu là vách kính Fix)',
  })
  @IsNumber()
  @IsOptional()
  @Min(0)
  @Max(4)
  numPanels?: number

  @ApiProperty({
    enum: AluminumSystem,
    default: AluminumSystem.XINGFA_55,
    example: AluminumSystem.XINGFA_55,
    description: 'Hệ nhôm. XINGFA_55: Mặc định tính theo Khung bao 65. Hệ khác: Bắt buộc truyền customDeductions.',
  })
  @IsEnum(AluminumSystem, { message: 'system không hợp lệ' })
  @IsNotEmpty()
  system: AluminumSystem

  @ApiProperty({
    example: 900,
    description: 'Kích thước phủ bì chiều rộng W (mm)',
  })
  @IsNumber()
  @IsPositive({ message: 'Chiều rộng phủ bì (rawWidth) phải là số dương' })
  rawWidth: number

  @ApiProperty({
    example: 2200,
    description: 'Kích thước phủ bì chiều cao H (mm)',
  })
  @IsNumber()
  @IsPositive({ message: 'Chiều cao phủ bì (rawHeight) phải là số dương' })
  rawHeight: number

  @ApiPropertyOptional({
    example: 1,
    default: 1,
    description: 'Số lượng bộ cửa giống hệt nhau',
  })
  @IsNumber()
  @IsOptional()
  @Min(1)
  quantity?: number

  @ApiProperty({
    enum: GlassType,
    default: GlassType.TEMPERED_8MM,
    example: GlassType.TEMPERED_8MM,
    description: 'Loại kính',
  })
  @IsEnum(GlassType, { message: 'glassType không hợp lệ' })
  @IsNotEmpty()
  glassType: GlassType

  @ApiPropertyOptional({
    example: 'Tường trát nghiêng 5mm, lấy theo mép ngoài',
    description: 'Ghi chú hiện trường',
  })
  @IsString()
  @IsOptional()
  wallNotes?: string

  @ApiPropertyOptional({
    type: CustomDeductionDto,
    description: 'Chỉ truyền khi dùng hệ nhôm khác khung bao 65',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => CustomDeductionDto)
  customDeductions?: CustomDeductionDto
}
