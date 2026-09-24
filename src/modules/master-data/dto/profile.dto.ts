import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString, Min } from 'class-validator'
import { AluminumSystem } from '@prisma/client'

export class CreateProfileDto {
  @ApiProperty({ example: 'C3328', description: 'Mã định danh thanh nhôm profile' })
  @IsString()
  @IsNotEmpty({ message: 'Mã cây nhôm không được để trống' })
  code: string

  @ApiProperty({
    enum: AluminumSystem,
    example: AluminumSystem.XINGFA_55,
    description: 'Hệ nhôm tương ứng',
  })
  @IsEnum(AluminumSystem, { message: 'Hệ nhôm không hợp lệ' })
  system: AluminumSystem

  @ApiProperty({
    example: 'Khung bao cửa đi mở quay hệ 55',
    description: 'Tên mô tả thanh nhôm',
  })
  @IsString()
  @IsNotEmpty({ message: 'Tên thanh nhôm không được để trống' })
  name: string

  @ApiProperty({
    example: 6000,
    description: 'Chiều dài tiêu chuẩn một cây nguyên (mm)',
    default: 6000,
  })
  @IsNumber()
  @Min(1000, { message: 'Chiều dài tiêu chuẩn phải từ 1000mm trở lên' })
  standardLengthMm: number

  @ApiProperty({
    example: 1.15,
    description: 'Trọng lượng trên 1 mét dài (kg/m) để tính khối lượng nhôm',
  })
  @IsNumber()
  @Min(0, { message: 'Trọng lượng phải lớn hơn 0' })
  weightPerMeter: number

  @ApiProperty({
    example: 135000,
    description: 'Giá vốn nhập vào trên 1 mét dài (VNĐ/m)',
  })
  @IsNumber()
  @Min(0, { message: 'Giá nhập không được nhỏ hơn 0' })
  costPricePerMeter: number

  @ApiPropertyOptional({
    example: {
      standingFrame: { formula: 'H', cutAngleLeft: 45, cutAngleRight: 90 },
      horizontalFrame: { formula: 'W', cutAngleLeft: 45, cutAngleRight: 45 },
    },
    description: 'Cấu hình công thức trừ hèm dạng JSON (có thể cấu hình sau)',
  })
  @IsOptional()
  deductionRules?: Record<string, any>
}

export class UpdateProfileDto {
  @ApiPropertyOptional({ example: 'Khung bao cửa đi mở quay hệ 55 (Dày 2.0mm)' })
  @IsOptional()
  @IsString()
  name?: string

  @ApiPropertyOptional({ example: 1.2 })
  @IsOptional()
  @IsNumber()
  weightPerMeter?: number

  @ApiPropertyOptional({ example: 140000 })
  @IsOptional()
  @IsNumber()
  costPricePerMeter?: number

  @ApiPropertyOptional({
    example: {
      standingFrame: { formula: 'H', cutAngleLeft: 45, cutAngleRight: 90 },
    },
  })
  @IsOptional()
  deductionRules?: Record<string, any>
}

export class QueryProfilesDto {
  @ApiPropertyOptional({
    enum: AluminumSystem,
    example: AluminumSystem.XINGFA_55,
    description: 'Lọc danh sách thanh nhôm theo hệ',
  })
  @IsOptional()
  @IsEnum(AluminumSystem)
  system?: AluminumSystem

  @ApiPropertyOptional({
    example: 'Khung bao',
    description: 'Tìm kiếm theo tên hoặc mã thanh nhôm',
  })
  @IsOptional()
  @IsString()
  keyword?: string
}
