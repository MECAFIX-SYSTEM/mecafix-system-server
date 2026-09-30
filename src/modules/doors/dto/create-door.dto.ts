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
  @IsNotEmpty({ message: 'doorWidthDeduction không được để trống khi dùng XINGFA_100' })
  doorWidthDeduction: number

  @ApiProperty({
    example: 45,
    description: 'Số mm trừ chiều cao cánh (H - y = Cánh cao)',
  })
  @IsNumber({}, { message: 'doorHeightDeduction phải là số' })
  @IsNotEmpty({ message: 'doorHeightDeduction không được để trống khi dùng XINGFA_100' })
  doorHeightDeduction: number

  @ApiProperty({
    example: 145,
    description: 'Số mm trừ kính từ cánh (hoặc từ phủ bì với vách Fix)',
  })
  @IsNumber({}, { message: 'glassWidthDeduction phải là số' })
  @IsNotEmpty({ message: 'glassWidthDeduction không được để trống khi dùng XINGFA_100' })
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
    default: AluminumSystem.XINGFA_65,
    example: AluminumSystem.XINGFA_65,
    description:
      'Hệ nhôm: XINGFA_65 (Mặc định công thức Khung Bao 65 & giá 2.500.000 đ/m2) | XINGFA_100 (Bắt buộc truyền customDeductions và customUnitPrice)',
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
    example: 3200000,
    description:
      'Đơn giá VNĐ / m2 (BẮT BUỘC TRUYỀN KHI CHỌN XINGFA_100. Đối với XINGFA_65 để trống sẽ tự lấy 2.500.000 đ/m2)',
  })
  @IsNumber()
  @IsPositive({ message: 'Đơn giá phải là số dương' })
  @IsOptional()
  customUnitPrice?: number

  @ApiPropertyOptional({
    type: CustomDeductionDto,
    description: 'BẮT BUỘC TRUYỀN KHI CHỌN XINGFA_100 (Nhập đầy đủ số đo trừ hèm cánh và kính).',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => CustomDeductionDto)
  customDeductions?: CustomDeductionDto
}
