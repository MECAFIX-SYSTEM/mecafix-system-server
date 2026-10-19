import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { DoorType } from '@prisma/client'

/** Số đo từng khoang (chỉ có với cửa chia đố) */
export class Door2DComponentDto {
  @ApiProperty({ example: 'TOP', description: 'Vị trí khoang: TOP, BOTTOM, LEFT, CENTER, RIGHT, GRID_1...' })
  position: string

  @ApiPropertyOptional({ enum: DoorType, nullable: true, example: DoorType.FIXED_WINDOW })
  doorType: DoorType | null

  @ApiProperty({ example: 1200, description: 'Chiều rộng phủ bì khoang (mm)' })
  rawWidth: number

  @ApiProperty({ example: 800, description: 'Chiều cao phủ bì khoang (mm)' })
  rawHeight: number

  @ApiProperty({ example: 820, description: 'Chiều rộng cánh khoang (mm); 0 = vách Fix' })
  sashWidth: number

  @ApiProperty({ example: 2155, description: 'Chiều cao cánh khoang (mm); 0 = vách Fix' })
  sashHeight: number

  @ApiProperty({ example: 675, description: 'Chiều rộng kính lý thuyết của khoang (mm)' })
  glassWidth: number

  @ApiProperty({ example: 2010, description: 'Chiều cao kính lý thuyết của khoang (mm)' })
  glassHeight: number
}

export class Door2DResponseDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d' })
  id: string

  @ApiProperty({ example: 'D1', description: 'Mã bộ cửa trên bản vẽ' })
  code: string

  @ApiPropertyOptional({
    nullable: true,
    example: 'DOOR_1P_IN-LEFT_TRANSOM_FIX',
    description: 'null nếu cửa chưa gán variant',
  })
  variantKey: string | null

  @ApiPropertyOptional({ nullable: true, example: 'Cửa đi 1 cánh mở quay trong trái, phía trên chia ô Fix' })
  variantName: string | null

  @ApiProperty({ enum: DoorType, example: DoorType.CASEMENT_DOOR })
  doorType: DoorType

  @ApiProperty({ example: 950, description: 'Chiều rộng phủ bì W (mm)' })
  rawWidth: number

  @ApiProperty({ example: 2200, description: 'Chiều cao phủ bì H (mm)' })
  rawHeight: number

  @ApiProperty({ example: 820, description: 'Chiều rộng cánh (mm), 0 = vách Fix' })
  sashWidth: number

  @ApiProperty({ example: 2155, description: 'Chiều cao cánh (mm), 0 = vách Fix' })
  sashHeight: number

  @ApiProperty({
    example: 675,
    description: 'Chiều rộng kính lý thuyết (mm). Với cửa chia đố là của khoang đầu tiên — nên dùng components[].',
  })
  glassWidth: number

  @ApiProperty({
    example: 2010,
    description: 'Chiều cao kính lý thuyết (mm). Với cửa chia đố là của khoang đầu tiên — nên dùng components[].',
  })
  glassHeight: number

  @ApiPropertyOptional({
    type: [Door2DComponentDto],
    nullable: true,
    description: 'Số đo phủ bì + cánh + kính theo từng khoang. null với cửa chưa đo.',
  })
  components: Door2DComponentDto[] | null
}
