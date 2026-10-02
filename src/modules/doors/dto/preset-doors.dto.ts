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
} from 'class-validator'
import { Type } from 'class-transformer'
import { DoorType } from '@prisma/client'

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
    example: 'DOOR_TRANSOM_FIX_2P', // <--- Cập nhật key chuẩn mới theo allVariantRules-final.json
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
