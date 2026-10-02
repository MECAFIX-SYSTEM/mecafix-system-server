import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { DoorType } from '@prisma/client'

export class VariantComponentDto {
  @ApiProperty({ example: 'TOP', description: 'Vị trí khoang: TOP, BOTTOM, LEFT, RIGHT, CENTER, GRID, SINGLE' })
  position: string

  @ApiProperty({ enum: DoorType, example: DoorType.FIXED_WINDOW, description: 'Loại cửa của khoang này' })
  doorType: DoorType
}

export class DoorVariantResponseDto {
  @ApiProperty()
  id: string

  @ApiProperty()
  variantKey: string

  @ApiProperty()
  name: string

  // ĐÃ XÓA KHAI BÁO doorType Ở ĐÂY VÌ CỘT NÀY ĐÃ BỊ XÓA KHỎI BẢNG DOOR_VARIANT_RULE

  @ApiProperty()
  ruleDescription: string

  @ApiProperty({
    example: '+ Nhập chiều rộng phủ bì ô fix\n+ Nhập chiều cao phủ bì ô fix',
    description: 'Chỉ dẫn các ô form thợ đo cần nhập',
  })
  surveyorFormGuide: string

  @ApiProperty()
  requiresMullionDimension: boolean

  @ApiPropertyOptional({
    type: [VariantComponentDto],
    nullable: true,
    description: 'Cấu trúc các khoang thành phần',
  })
  components?: VariantComponentDto[] | null

  @ApiProperty()
  isActive: boolean

  @ApiProperty()
  createdAt: Date

  @ApiProperty()
  updatedAt: Date
}
