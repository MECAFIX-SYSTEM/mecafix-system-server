import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsString, IsNotEmpty, IsEnum, IsNumber, IsPositive, IsOptional, Min, Max } from 'class-validator'
import { AluminumSystem, DoorType, GlassType, OpeningDirection } from '@prisma/client'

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
    description: 'Loại cửa: CASEMENT_DOOR (Cửa đi), CASEMENT_WINDOW (Cửa sổ), FIXED_WINDOW (Vách fix)',
  })
  @IsEnum(DoorType, { message: 'doorType không hợp lệ' })
  @IsNotEmpty()
  doorType: DoorType

  @ApiProperty({ enum: AluminumSystem, description: 'Hệ nhôm được chọn riêng cho bộ cửa này.' })
  @IsEnum(AluminumSystem)
  system: AluminumSystem

  @ApiPropertyOptional({ enum: GlassType, description: 'Loại kính riêng cho bộ cửa; mặc định theo hệ nhôm.' })
  @IsOptional()
  @IsEnum(GlassType)
  glassType?: GlassType

  @ApiPropertyOptional({
    example: 'Đen nhám',
    description: 'Màu nhôm riêng cho cửa; nếu bỏ trống thì dùng màu mặc định của project.',
  })
  @IsOptional()
  @IsString()
  aluminumColor?: string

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
    description: 'Số cánh của bộ cửa: 1 cánh, 2 cánh (hoặc 0 nếu là vách kính Fix)',
  })
  @IsNumber()
  @IsOptional()
  @Min(0)
  @Max(4)
  numPanels?: number

  @ApiProperty({
    example: 900,
    description: 'Kích thước phủ bì chiều rộng W (mm) do thợ đo tại ô tường',
  })
  @IsNumber()
  @IsPositive({ message: 'Chiều rộng phủ bì (rawWidth) phải là số dương' })
  rawWidth: number

  @ApiProperty({
    example: 2200,
    description: 'Kích thước phủ bì chiều cao H (mm) do thợ đo tại ô tường',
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

  @ApiPropertyOptional({
    example: 'Tường trát nghiêng 5mm, lấy theo mép ngoài',
    description: 'Ghi chú hiện trường cho thợ xưởng / thợ lắp',
  })
  @IsString()
  @IsOptional()
  wallNotes?: string
}
