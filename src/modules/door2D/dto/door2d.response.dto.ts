import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { DoorType, GlassType, OpeningDirection } from '@prisma/client'

/** Phần tử của DoorVariantRule.components */
export class Door2DVariantComponentDto {
  @ApiProperty({ example: 'TOP', description: 'Vị trí khoang: SINGLE, TOP, BOTTOM, LEFT, CENTER, RIGHT, GRID' })
  position: string

  @ApiProperty({ enum: DoorType, example: DoorType.FIXED_WINDOW })
  doorType: DoorType
}

export class Door2DVariantRuleDto {
  @ApiProperty({ example: 'DOOR_1P_IN-LEFT_TRANSOM_FIX' })
  variantKey: string

  @ApiProperty({ example: 'Cửa đi 1 cánh mở quay trong trái, phía trên chia ô Fix' })
  name: string

  @ApiProperty({ example: true })
  requiresMullionDimension: boolean

  @ApiPropertyOptional({ type: [Door2DVariantComponentDto], nullable: true })
  components: Door2DVariantComponentDto[] | null
}

/** Phần tử của Door.componentPanels */
export class Door2DComponentPanelsDto {
  @ApiProperty({ example: 'BOTTOM' })
  position: string

  @ApiProperty({ example: 2 })
  numPanels: number
}

/** Phần tử của Door.componentMeasurements */
export class Door2DComponentMeasurementDto {
  @ApiProperty({ example: 'TOP', description: 'Vị trí khoang (GRID dùng GRID_1, GRID_2...)' })
  position: string

  @ApiPropertyOptional({ enum: DoorType, nullable: true, example: DoorType.CASEMENT_DOOR })
  doorType: DoorType | null

  @ApiProperty({ example: 1200, description: 'Chiều rộng phủ bì khoang (mm)' })
  rawWidth: number

  @ApiProperty({ example: 800, description: 'Chiều cao phủ bì khoang (mm)' })
  rawHeight: number

  @ApiProperty({ example: 725, description: 'Chiều rộng kính lý thuyết của khoang (mm)' })
  glassWidthTheory: number

  @ApiProperty({ example: 2010, description: 'Chiều cao kính lý thuyết của khoang (mm)' })
  glassHeightTheory: number

  @ApiProperty({ example: 820, description: 'Chiều rộng cánh của khoang (mm); 0 nếu là vách Fix hoặc dữ liệu đo cũ' })
  sashWidth: number

  @ApiProperty({ example: 2155, description: 'Chiều cao cánh của khoang (mm); 0 nếu là vách Fix hoặc dữ liệu đo cũ' })
  sashHeight: number
}

export class Door2DResponseDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d' })
  id: string

  @ApiProperty({ example: 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d' })
  projectId: string

  @ApiProperty({ example: 'D1', description: 'Mã bộ cửa trên bản vẽ' })
  code: string

  @ApiProperty({ enum: DoorType, example: DoorType.CASEMENT_DOOR })
  doorType: DoorType

  @ApiPropertyOptional({ enum: OpeningDirection, nullable: true, example: OpeningDirection.LEFT })
  openingDirection: OpeningDirection | null

  @ApiProperty({ example: 950, description: 'Chiều rộng phủ bì W (mm)' })
  rawWidth: number

  @ApiProperty({ example: 2200, description: 'Chiều cao phủ bì H (mm)' })
  rawHeight: number

  @ApiPropertyOptional({ nullable: true, example: 1, description: 'Số cánh (cửa đơn); null với cửa fix / cửa chia đố' })
  numPanels: number | null

  @ApiPropertyOptional({ type: [Door2DComponentPanelsDto], nullable: true })
  componentPanels: Door2DComponentPanelsDto[] | null

  @ApiPropertyOptional({
    type: [Door2DComponentMeasurementDto],
    nullable: true,
    description: 'Số đo, kính và cánh theo từng khoang. Cửa chia đố: dùng cái này để vẽ cánh từng khoang.',
  })
  componentMeasurements: Door2DComponentMeasurementDto[] | null

  @ApiProperty({ example: 1 })
  quantity: number

  @ApiPropertyOptional({ nullable: true, example: 'Tường trát phẳng' })
  wallNotes: string | null

  @ApiProperty({ enum: GlassType, example: GlassType.TEMPERED_8MM })
  glassType: GlassType

  @ApiProperty({ example: 725, description: 'Chiều rộng kính lý thuyết (mm)' })
  glassWidthTheory: number

  @ApiProperty({ example: 2010, description: 'Chiều cao kính lý thuyết (mm)' })
  glassHeightTheory: number

  @ApiProperty({
    example: 820,
    description:
      'Chiều rộng cánh (mm), 0 = vách Fix. Với cửa chia đố đây là cánh của khoang đầu tiên, xem componentMeasurements[].sashWidth',
  })
  sashWidth: number

  @ApiProperty({
    example: 2155,
    description:
      'Chiều cao cánh (mm), 0 = vách Fix. Với cửa chia đố đây là cánh của khoang đầu tiên, xem componentMeasurements[].sashHeight',
  })
  sashHeight: number

  @ApiPropertyOptional({ type: Door2DVariantRuleDto, nullable: true, description: 'null nếu cửa chưa gán variant' })
  variantRule: Door2DVariantRuleDto | null
}
