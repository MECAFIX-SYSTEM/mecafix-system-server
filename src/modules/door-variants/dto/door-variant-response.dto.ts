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

  @ApiPropertyOptional({ nullable: true, description: 'Object key ảnh minh họa trên S3/B2' })
  imageKey?: string | null

  @ApiPropertyOptional({ nullable: true, description: 'Signed URL xem ảnh, hết hạn sau 1 giờ' })
  imageUrl?: string | null

  @ApiProperty()
  isActive: boolean

  @ApiProperty()
  createdAt: Date

  @ApiProperty()
  updatedAt: Date
}
