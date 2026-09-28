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
    description: 'ID của công trình (lấy từ API danh sách công trình)',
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
    description:
      'Loại cửa: CASEMENT_DOOR (Cửa đi mở quay), CASEMENT_WINDOW (Cửa sổ), FIXED_WINDOW (Vách fix), SLIDING_DOOR (Cửa lùa)',
  })
  @IsEnum(DoorType, { message: 'doorType không hợp lệ' })
  @IsNotEmpty()
  doorType: DoorType

  @ApiPropertyOptional({
    example: 1,
    default: 1,
    description: 'Số cánh của bộ cửa: 1 cánh, 2 cánh (hoặc 0 nếu là vách kính Fix)',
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
    description:
      'Hệ nhôm. Nếu chọn XINGFA_55: MẶC ĐỊNH TỰ TÍNH THEO KHUNG BAO 65 (Không cần truyền customDeductions). Nếu chọn hệ khác: BẮT BUỘC TRUYỀN customDeductions.',
  })
  @IsEnum(AluminumSystem, { message: 'system không hợp lệ' })
  @IsNotEmpty()
  system: AluminumSystem

  @ApiProperty({
    example: 900,
    description: 'Kích thước phủ bì chiều rộng W (mm) do thợ đo được',
  })
  @IsNumber()
  @IsPositive({ message: 'Chiều rộng phủ bì (rawWidth) phải là số dương' })
  rawWidth: number

  @ApiProperty({
    example: 2200,
    description: 'Kích thước phủ bì chiều cao H (mm) do thợ đo được',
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
    description: 'Loại kính: TEMPERED_8MM (8 ly CL), TEMPERED_10MM (10 ly CL), LAMINATED_8_38MM (dán an toàn)...',
  })
  @IsEnum(GlassType, { message: 'glassType không hợp lệ' })
  @IsNotEmpty()
  glassType: GlassType

  @ApiPropertyOptional({
    example: 'Tường trát nghiêng 5mm, lấy theo mép ngoài',
    description: 'Ghi chú hiện trường cho thợ xưởng / thợ lắp',
  })
  @IsString()
  @IsOptional()
  wallNotes?: string

  @ApiPropertyOptional({
    type: CustomDeductionDto,
    description: 'CHỈ TRUYỀN KHI LÀM HỆ NHÔM KHÁC KHUNG BAO 65. Bắt buộc nhập đầy đủ số đo trừ hèm cánh và kính.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => CustomDeductionDto)
  customDeductions?: CustomDeductionDto
}
