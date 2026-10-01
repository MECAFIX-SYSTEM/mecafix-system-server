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
    description: 'Mã/Ký hiệu bộ cửa (D1, D2, W1, FIX1...) trên bản vẽ',
  })
  @IsString()
  @IsNotEmpty({ message: 'Mã cửa (code) không được để trống' })
  code: string

  @ApiProperty({
    enum: DoorType,
    example: DoorType.CASEMENT_DOOR,
    description: 'Loại cửa: CASEMENT_DOOR, CASEMENT_WINDOW hoặc FIXED_WINDOW',
  })
  @IsEnum(DoorType, { message: 'doorType không hợp lệ' })
  @IsNotEmpty({ message: 'doorType không được để trống' })
  doorType: DoorType

  @ApiProperty({
    example: 'DOOR_TRANSOM_FIX_2P_OUT',
    description: 'BẮT BUỘC: Mã biến thể quy tắc đo (Variant Key) cho bộ cửa này',
  })
  @IsString()
  @IsNotEmpty({ message: 'variantKey không được để trống cho từng bộ cửa' })
  variantKey: string

  @ApiPropertyOptional({
    example: 1,
    default: 1,
    description: 'Số lượng bộ cửa giống nhau',
  })
  @IsNumber()
  @IsOptional()
  @Min(1, { message: 'Số lượng bộ cửa tối thiểu là 1' })
  quantity?: number

  @ApiPropertyOptional({
    example: 'Cửa chính ra vào phòng khách tầng 1',
    description: 'Vị trí hoặc ghi chú hiện trường',
  })
  @IsString()
  @IsOptional()
  wallNotes?: string
}

export class PresetDoorsDto {
  @ApiProperty({
    type: [PresetDoorItemDto],
    description:
      'Mảng danh sách các bộ cửa. Có bao nhiêu bộ cửa thì truyền bấy nhiêu object tương ứng, mỗi object bắt buộc phải có variantKey.',
  })
  @IsArray({ message: 'doors phải là một danh sách (mảng)' })
  @ArrayMinSize(1, { message: 'Danh sách cửa phải có ít nhất 1 bộ cửa' })
  @ValidateNested({ each: true })
  @Type(() => PresetDoorItemDto)
  doors: PresetDoorItemDto[]
}
