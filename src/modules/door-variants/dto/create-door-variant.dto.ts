import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsString, IsNotEmpty, IsEnum, IsBoolean, IsOptional, IsArray, ValidateNested } from 'class-validator'
import { Type } from 'class-transformer'
import { DoorType } from '@prisma/client'

export class VariantComponentItemDto {
  @ApiProperty({
    example: 'TOP',
    description: 'Vị trí khoang: TOP, BOTTOM, LEFT, RIGHT, CENTER, GRID, SINGLE',
  })
  @IsString()
  @IsNotEmpty({ message: 'position không được để trống' })
  position: string

  @ApiProperty({
    enum: DoorType,
    example: DoorType.FIXED_WINDOW,
    description: 'Loại cửa của khoang này: FIXED_WINDOW, CASEMENT_WINDOW, CASEMENT_DOOR',
  })
  @IsEnum(DoorType, { message: 'doorType của component không hợp lệ' })
  @IsNotEmpty({ message: 'doorType của component không được để trống' })
  doorType: DoorType
}

export class CreateDoorVariantDto {
  @ApiProperty({
    example: 'WIN_1P_IN-LEFT_TRANSOM_FIX',
    description:
      'Mã định danh duy nhất (Unique Key). Quy ước: [DOOR|WIN|FIX]_[1P|2P]_[IN|OUT|AWN][-LEFT|-RIGHT][_TRANSOM_...]',
  })
  @IsString()
  @IsNotEmpty({ message: 'variantKey không được để trống' })
  variantKey: string

  @ApiProperty({
    example: 'Cửa sổ 1 cánh mở vào trong bên trái, phía trên chia ô Fix',
    description: 'Tên quy cách hiển thị',
  })
  @IsString()
  @IsNotEmpty({ message: 'name không được để trống' })
  name: string

  @ApiPropertyOptional({
    example: '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix',
    description: 'Hướng dẫn các ô số đo thợ cần nhập trên form (Để rỗng nếu chưa có)',
  })
  @IsString()
  @IsOptional()
  surveyorFormGuide?: string

  @ApiProperty({
    example: 'Phần trên là Ô Fix chết, phần dưới là Cửa sổ 1 cánh...',
    description: 'Đoạn chỉ dẫn quy tắc đo cho thợ hiện trường',
  })
  @IsString()
  @IsNotEmpty({ message: 'ruleDescription không được để trống' })
  ruleDescription: string

  @ApiProperty({
    example: true,
    description:
      'Quy cách đo đố:\n- true: Cửa có chia đố / đa khoang -> BẮT BUỘC truyền mảng components có ít nhất 2 phần tử (trừ kiểu GRID)\n- false: Cửa đơn không chia đố -> KHÔNG TRUYỀN components (hệ thống tự tạo 1 component SINGLE) hoặc truyền 1 component',
  })
  @IsBoolean()
  requiresMullionDimension: boolean

  @ApiPropertyOptional({
    type: [VariantComponentItemDto],
    example: [
      { position: 'TOP', doorType: DoorType.FIXED_WINDOW },
      { position: 'BOTTOM', doorType: DoorType.CASEMENT_WINDOW },
    ],
    description: 'Danh sách các khoang thành phần. Bắt buộc tối thiểu 2 phần tử khi requiresMullionDimension = true',
  })
  @IsArray()
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => VariantComponentItemDto)
  components?: VariantComponentItemDto[]

  @ApiPropertyOptional({ default: true })
  @IsBoolean()
  @IsOptional()
  isActive?: boolean
}
