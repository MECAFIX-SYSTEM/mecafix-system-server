import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { DoorType, QcItemStatus } from '@prisma/client'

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

/** 1 dòng thanh nhôm của bộ cửa */
export class Door2DAluminumItemDto {
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'aa10c5fd-42db-4a12-b110-a9af887c1006',
    description: 'DoorCutItem.id. null khi là bản xem trước (aluminum.isPreview = true)',
  })
  id: string | null

  @ApiProperty({ example: 'D02-KBĐ', description: 'Mã viết bút lông lên thanh nhôm' })
  pieceLabel: string

  @ApiProperty({ example: 'Khung bao đứng', description: 'Vị trí thanh trên bản vẽ 2D' })
  partName: string

  @ApiProperty({
    type: String,
    nullable: true,
    example: null,
    description: 'null nếu cửa đơn; TOP / BOTTOM / LEFT / CENTER / RIGHT... nếu cửa chia đố',
  })
  componentPosition: string | null

  @ApiProperty({ example: 'C3328', description: 'Mã cây nhôm' })
  profileCode: string

  @ApiProperty({ example: 'Khung bao cửa đi', description: 'Tên cây nhôm' })
  profileName: string

  @ApiProperty({ example: 2200, description: 'Chiều dài cắt của 1 thanh (mm)' })
  cutLengthMm: number

  @ApiProperty({ example: 45, description: 'Góc cắt đầu trái: 45 = vát, 90 = vuông' })
  cutAngleLeft: number

  @ApiProperty({ example: 90, description: 'Góc cắt đầu phải: 45 = vát, 90 = vuông' })
  cutAngleRight: number

  @ApiProperty({ example: 2, description: 'Số thanh cần cắt của dòng này (đã nhân số lượng bộ cửa)' })
  quantity: number

  @ApiProperty({
    type: Boolean,
    nullable: true,
    example: false,
    description: 'Thợ cắt đã cắt chưa. null khi xem trước',
  })
  isCut: boolean | null

  @ApiProperty({
    enum: QcItemStatus,
    nullable: true,
    example: QcItemStatus.PENDING,
    description: 'Trạng thái QC thanh: PENDING | PASSED | REJECTED. null khi xem trước',
  })
  qcStatus: QcItemStatus | null

  @ApiProperty({
    type: Boolean,
    nullable: true,
    example: false,
    description: 'Thợ lắp đã ráp chưa. null khi xem trước',
  })
  isAssembled: boolean | null
}

/** Tổng hợp số thanh theo từng loại cây nhôm */
export class Door2DAluminumProfileDto {
  @ApiProperty({ example: 'C3328' })
  profileCode: string

  @ApiProperty({ example: 'Khung bao cửa đi' })
  profileName: string

  @ApiProperty({ example: 3, description: 'Số thanh của loại cây này trong bộ cửa' })
  totalPieces: number
}

/** Bóc tách nhôm của 1 bộ cửa */
export class Door2DAluminumDto {
  @ApiProperty({
    example: true,
    description:
      'true = bản XEM TRƯỚC (dự án còn QUOTED, tính tại chỗ, chưa lưu DB). false = bóc tách chính thức đã lưu khi chốt sản xuất',
  })
  isPreview: boolean

  @ApiProperty({ example: 7, description: 'Tổng số THANH nhôm cần cho bộ cửa này' })
  totalPieces: number

  @ApiProperty({ type: [Door2DAluminumProfileDto], description: 'Tổng hợp số thanh theo loại cây' })
  profiles: Door2DAluminumProfileDto[]

  @ApiProperty({
    type: [Door2DAluminumItemDto],
    description: 'Chi tiết từng thanh, đã sắp theo khoang (TOP → BOTTOM), khung bao trước, cánh sau',
  })
  items: Door2DAluminumItemDto[]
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

  @ApiPropertyOptional({
    type: Door2DAluminumDto,
    nullable: true,
    description:
      'Bóc tách nhôm của bộ cửa (cần bao nhiêu thanh, loại nào, dài bao nhiêu). null khi dự án còn SURVEYING, bộ cửa chưa đo đủ, hoặc danh mục cây nhôm chưa khai báo đủ.',
  })
  aluminum: Door2DAluminumDto | null
}
