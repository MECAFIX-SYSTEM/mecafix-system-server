import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsString, IsNotEmpty, IsEnum, IsBoolean, IsOptional, IsArray } from 'class-validator'
import { DoorType } from '@prisma/client'

export class CreateDoorVariantDto {
  @ApiProperty({ example: 'WIN_TRANSOM_1P_SWING' })
  @IsString()
  @IsNotEmpty({ message: 'variantKey không được để trống' })
  variantKey: string

  @ApiProperty({ example: 'Cửa sổ trên Fix dưới 1 cánh mở quay' })
  @IsString()
  @IsNotEmpty({ message: 'name không được để trống' })
  name: string

  @ApiPropertyOptional({
    enum: DoorType,
    description: 'Chỉ có ở cửa đơn lẻ. Biến thể chia đố kết hợp thì để trống',
  })
  @IsEnum(DoorType, { message: 'doorType không hợp lệ' })
  @IsOptional()
  doorType?: DoorType

  @ApiPropertyOptional({
    example: '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix',
  })
  @IsString()
  @IsOptional()
  surveyorFormGuide?: string

  @ApiProperty({ example: 'Phần trên là Ô Fix chết, phần dưới là Cửa sổ...' })
  @IsString()
  @IsNotEmpty({ message: 'ruleDescription không được để trống' })
  ruleDescription: string

  @ApiPropertyOptional({ default: false })
  @IsBoolean()
  @IsOptional()
  requiresMullionDimension?: boolean

  @ApiPropertyOptional({
    example: [
      { position: 'TOP', doorType: 'FIXED_WINDOW' },
      { position: 'BOTTOM', doorType: 'CASEMENT_WINDOW' },
    ],
    description: 'Danh sách các khoang thành phần',
  })
  @IsArray()
  @IsOptional()
  components?: Array<{ position: string; doorType: string }>

  @ApiPropertyOptional({ default: true })
  @IsBoolean()
  @IsOptional()
  isActive?: boolean
}
