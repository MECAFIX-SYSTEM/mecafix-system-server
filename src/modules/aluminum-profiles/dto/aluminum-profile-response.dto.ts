import { ApiProperty } from '@nestjs/swagger'
import { AluminumSystem, DoorType, ProfileRole, SupportedSwing } from '@prisma/client'

/**
 * 1 loại cây nhôm (bảng ProfileProductionRule).
 * Đây là phần `data` mà FE nhận được ở mọi API thành công (POST / GET / PATCH).
 */
export class AluminumProfileResponseDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d', description: 'ID loại cây nhôm (UUID)' })
  id: string

  @ApiProperty({ example: 'C3303', description: 'Mã cây nhôm, đã trim + viết hoa, duy nhất toàn hệ thống' })
  profileCode: string

  @ApiProperty({ example: 'Cánh cửa đi mở trong', description: 'Tên loại cây nhôm' })
  profileName: string

  @ApiProperty({
    enum: AluminumSystem,
    enumName: 'AluminumSystem',
    example: AluminumSystem.XINGFA_65,
    description: 'Hệ nhôm: XINGFA_65 hoặc OTHER_SYSTEM',
  })
  system: AluminumSystem

  @ApiProperty({
    type: String,
    nullable: true,
    example: null,
    description: 'Tên hệ nhôm tùy chỉnh. Chỉ có giá trị khi system = OTHER_SYSTEM, còn lại là null',
  })
  customSystemName: string | null

  @ApiProperty({
    type: Number,
    example: 5800,
    description: 'Chiều dài cây nguyên (mm), trả về dạng SỐ (không phải chuỗi)',
  })
  standardLengthMm: number

  @ApiProperty({
    enum: DoorType,
    enumName: 'DoorType',
    example: DoorType.CASEMENT_DOOR,
    description: 'Loại cửa: CASEMENT_DOOR (cửa đi), CASEMENT_WINDOW (cửa sổ), FIXED_WINDOW (vách fix)',
  })
  doorType: DoorType

  @ApiProperty({
    enum: ProfileRole,
    enumName: 'ProfileRole',
    example: ProfileRole.SASH,
    description: 'FRAME = khung bao, SASH = cánh',
  })
  role: ProfileRole

  @ApiProperty({
    enum: SupportedSwing,
    enumName: 'SupportedSwing',
    example: SupportedSwing.IN,
    description: 'Hướng mở: IN (mở trong), OUT (mở ngoài), NONE (dùng chung)',
  })
  supportedSwing: SupportedSwing

  @ApiProperty({ type: Number, example: 2, description: 'Số thanh đứng cho 1 bộ. Server tự tính, luôn = 2' })
  verticalQty: number

  @ApiProperty({
    type: Number,
    example: 2,
    description: 'Số thanh ngang cho 1 bộ. Server tự tính: khung bao cửa đi (CASEMENT_DOOR + FRAME) = 1, còn lại = 2',
  })
  horizontalQty: number

  @ApiProperty({
    type: Number,
    example: 2,
    description: 'Lượng dư chừa thêm cho mỗi thanh (mm), trả về dạng SỐ. Mặc định 0',
  })
  pieceAllowanceMm: number

  @ApiProperty({
    type: String,
    format: 'date-time',
    example: '2026-10-20T08:30:00.000Z',
    description: 'Thời điểm tạo (ISO 8601)',
  })
  createdAt: Date

  @ApiProperty({
    type: String,
    format: 'date-time',
    example: '2026-10-20T08:30:00.000Z',
    description: 'Thời điểm cập nhật gần nhất (ISO 8601)',
  })
  updatedAt: Date
}

// =========================================================================
// Response bọc ngoài bởi TransformResponseInterceptor: { success, data }
// =========================================================================

/** POST (201), GET :id (200), PATCH (200): trả về 1 bản ghi */
export class AluminumProfileEnvelopeDto {
  @ApiProperty({ example: true, description: 'Luôn = true khi thành công' })
  success: boolean

  @ApiProperty({ type: AluminumProfileResponseDto, description: 'Bản ghi loại cây nhôm' })
  data: AluminumProfileResponseDto
}

/** GET danh sách (200): trả về mảng, không phân trang */
export class AluminumProfileListEnvelopeDto {
  @ApiProperty({ example: true, description: 'Luôn = true khi thành công' })
  success: boolean

  @ApiProperty({
    type: [AluminumProfileResponseDto],
    description: 'Danh sách loại cây nhôm. Mảng rỗng [] nếu không có bản ghi nào khớp (vẫn là 200)',
  })
  data: AluminumProfileResponseDto[]
}

/** Nội dung `data` của API xóa */
export class DeleteAluminumProfileResultDto {
  @ApiProperty({ example: 'Đã xóa thành công loại cây nhôm C3303', description: 'Thông báo kết quả xóa' })
  message: string
}

/** DELETE (200) */
export class DeleteAluminumProfileEnvelopeDto {
  @ApiProperty({ example: true, description: 'Luôn = true khi thành công' })
  success: boolean

  @ApiProperty({ type: DeleteAluminumProfileResultDto })
  data: DeleteAluminumProfileResultDto
}

/** Dạng lỗi chung do HttpExceptionFilter trả về (400, 401, 403, 404, 409, 500) */
export class ApiErrorResponseDto {
  @ApiProperty({ example: false, description: 'Luôn = false khi lỗi' })
  success: boolean

  @ApiProperty({ example: 400, description: 'HTTP status code' })
  statusCode: number

  @ApiProperty({
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    example: 'Mô tả lỗi. Lỗi validate DTO thì là mảng các chuỗi',
    description: 'Chuỗi (lỗi nghiệp vụ) hoặc mảng chuỗi (lỗi validate từng field)',
  })
  message: string | string[]

  @ApiProperty({ example: '2026-10-20T08:30:00.000Z', description: 'Thời điểm xảy ra lỗi (ISO 8601)' })
  timestamp: string

  @ApiProperty({ example: '/api/v1/aluminum-profiles', description: 'Đường dẫn request gây lỗi' })
  path: string
}
