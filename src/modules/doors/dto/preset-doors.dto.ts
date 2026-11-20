import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import {
  IsString,
  IsNotEmpty,
  IsEnum,
  IsNumber,
  IsOptional,
  IsArray,
  ValidateNested,
  Min,
  ArrayMinSize,
  IsInt,
  Max,
} from 'class-validator'
import { Type } from 'class-transformer'
import { AluminumSystem, DoorType, GlassType } from '@prisma/client'

export class PresetDoorComponentPanelsDto {
  @ApiProperty({
    example: 'TOP',
    description: 'Vị trí component trong variant; với GRID dùng vị trí GRID',
  })
  @IsString()
  @IsNotEmpty()
  position: string

  @ApiProperty({
    enum: [1, 2],
    example: 2,
    description: 'Số cánh của component cửa đi/cửa sổ mở',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2)
  numPanels: number
}

export class PresetDoorItemDto {
  @ApiProperty({
    example: 'D1',
    description: 'Mã định danh riêng cho từng bộ cửa (D1, D2, W1, FIX1...) trên bản vẽ',
  })
  @IsString()
  @IsNotEmpty({ message: 'Mã cửa (code) không được để trống' })
  code: string

  @ApiProperty({
    enum: DoorType,
    example: DoorType.CASEMENT_DOOR,
    description: 'Loại cửa: CASEMENT_DOOR (Cửa đi), CASEMENT_WINDOW (Cửa sổ), FIXED_WINDOW (Vách fix)',
  })
  @IsEnum(DoorType, { message: 'doorType không hợp lệ' })
  @IsNotEmpty({ message: 'doorType không được để trống' })
  doorType: DoorType

  @ApiProperty({
    enum: AluminumSystem,
    description: 'Bắt buộc chọn hệ nhôm cho riêng bộ cửa này; không kế thừa từ project.',
  })
  @IsEnum(AluminumSystem)
  system: AluminumSystem

  @ApiPropertyOptional({
    enum: GlassType,
    description: 'Loại kính riêng cho bộ cửa này; mặc định lấy theo hệ nhôm đã chọn.',
  })
  @IsOptional()
  @IsEnum(GlassType)
  glassType?: GlassType

  @ApiPropertyOptional({
    example: 'Đen nhám',
    description: 'Màu nhôm riêng của cửa; nếu bỏ trống thì dùng màu mặc định của project.',
  })
  @IsOptional()
  @IsString()
  aluminumColor?: string

  @ApiPropertyOptional({
    enum: [1, 2],
    example: 1,
    description:
      'Dùng cho cửa không chia đố CASEMENT_DOOR/CASEMENT_WINDOW. Với cửa chia đố, truyền componentPanels thay vào đó. Không dùng cho FIXED_WINDOW.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'numPanels phải là số nguyên' })
  @Min(1, { message: 'numPanels phải là 1 hoặc 2' })
  @Max(2, { message: 'numPanels phải là 1 hoặc 2' })
  numPanels?: number

  @ApiPropertyOptional({
    type: [PresetDoorComponentPanelsDto],
    description:
      'Dùng cho cửa chia đố: khai báo số cánh riêng theo position của từng component cửa đi/cửa sổ mở. Không khai báo component FIXED_WINDOW.',
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PresetDoorComponentPanelsDto)
  @IsOptional()
  componentPanels?: PresetDoorComponentPanelsDto[]

  @ApiProperty({
    example: 'DOOR_2P_IN_TRANSOM_FIX', // key chuẩn trong allVariantRules-cuoicung.json
    description: 'Mã biến thể quy tắc đo (Variant Key) gán riêng cho bộ cửa này',
  })
  @IsString()
  @IsNotEmpty({ message: 'variantKey không được để trống' })
  variantKey: string

  @ApiPropertyOptional({
    example: 'Cửa sảnh chính tầng 1',
    description: 'Ghi chú vị trí lắp đặt cụ thể cho bộ cửa này',
  })
  @IsString()
  @IsOptional()
  wallNotes?: string
}

export class PresetDoorsDto {
  @ApiProperty({
    example: 3,
    description: 'Tổng số lượng bộ cửa của công trình. Bắt buộc phải bằng đúng số lượng object trong mảng doors!',
  })
  @IsNumber({}, { message: 'totalDoors phải là số nguyên' })
  @Min(1, { message: 'totalDoors tối thiểu là 1 bộ cửa' })
  totalDoors: number

  @ApiProperty({
    type: [PresetDoorItemDto],
    description:
      'Mảng danh sách các bộ cửa. Mỗi object đại diện cho 1 bộ cửa độc lập (số phần tử phải bằng đúng totalDoors)',
  })
  @IsArray({ message: 'doors phải là một danh sách (mảng)' })
  @ArrayMinSize(1, { message: 'Danh sách doors phải có ít nhất 1 bộ cửa' })
  @ValidateNested({ each: true })
  @Type(() => PresetDoorItemDto)
  doors: PresetDoorItemDto[]
}
