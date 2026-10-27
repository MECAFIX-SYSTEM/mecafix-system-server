/**
 * cut-list-response.dto.ts - MÔ TẢ RESPONSE TRẢ VỀ CHO FE TRÊN SWAGGER
 *
 * Các class này KHÔNG dùng để validate, chỉ để Swagger hiển thị rõ API trả về những field nào.
 *
 * Cấu trúc lồng nhau, từ trong ra ngoài:
 *   CutListCutDto                  1 thanh cắt
 *   CutListBarDto                  1 cây nguyên chứa nhiều thanh
 *   CutListOptionDto               1 phương án tối ưu (Option 1 / Option 2) để chủ xưởng so sánh
 *   CutListPlanSummaryDto          1 loại cây, KHÔNG có cuttingPatterns (dùng cho danh sách)
 *   CutListPlanResponseDto         1 loại cây, CÓ cuttingPatterns (dùng cho chi tiết)
 *   CutListPlanListEnvelopeDto     { success, data: Summary[] }
 *   CutListPlanDetailEnvelopeDto   { success, data: Plan }
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { CutOptimizationStrategy } from '@prisma/client'

/** 1 thanh được cắt từ cây nguyên */
export class CutListCutDto {
  @ApiProperty({ example: 2200, description: 'Chiều dài thanh cần cắt (mm)' })
  length: number

  @ApiProperty({ example: 'D01-KBĐ', description: 'Mã viết bút lông lên thanh nhôm' })
  pieceLabel: string

  @ApiProperty({ example: 45, description: 'Góc cắt đầu trái (độ): 90 = cắt vuông, 45 = cắt vát' })
  cutAngleLeft: number

  @ApiProperty({ example: 45, description: 'Góc cắt đầu phải (độ): 90 = cắt vuông, 45 = cắt vát' })
  cutAngleRight: number

  @ApiProperty({
    example: 8.4,
    description:
      'Hao phí lưỡi cưa của thanh này (mm) = hao đầu trái + hao đầu phải. ' +
      'Mỗi đầu cắt 90° hao 3mm, mỗi đầu cắt 45° hao 4,2mm (3 + 1,2). ' +
      'VD: khung bao đứng cửa đi (45°/90°) = 7,2mm; thanh 45°/45° (khung bao cửa sổ, ô fix, cánh...) = 8,4mm',
  })
  lossMm: number
}

/** 1 cây nhôm nguyên và các thanh cắt ra từ nó */
export class CutListBarDto {
  @ApiProperty({
    example: 1,
    description: 'Thứ tự cây (bắt đầu từ 1). Cây 1 là cây được lấp đầy nhất, thợ cắt cây này trước',
  })
  barIndex: number

  @ApiProperty({ example: 5800, description: 'Chiều dài cây nguyên (mm)' })
  stockLength: number

  @ApiProperty({ example: 0, description: 'Đầu cây bỏ đi vì méo (mm). 0 nếu cây thẳng' })
  trimMm: number

  @ApiProperty({ example: 33.6, description: 'Tổng hao phí lưỡi cưa trên cây này (mm), cộng hao 2 đầu của mọi thanh' })
  kerfLossMm: number

  @ApiProperty({ example: 166.4, description: 'Đoạn dư còn lại ở cuối cây sau khi cắt hết (mm), có thể tận dụng' })
  offcutMm: number

  @ApiProperty({
    example: 200,
    description: 'Tổng hao hụt (mm) = chiều dài cây - tổng chiều dài các thanh = trimMm + kerfLossMm + offcutMm',
  })
  waste: number

  @ApiProperty({
    example: false,
    description:
      'true = đoạn dư của cây này đạt mức chủ xưởng mong muốn (pieceAllowanceMm trở lên), là đầu mẩu giữ lại dùng, ' +
      'KHÔNG tính vào hao hụt. false = đoạn dư là hao hụt',
  })
  isReusableOffcut: boolean

  @ApiProperty({ type: [CutListCutDto], description: 'Các thanh cắt từ cây này' })
  cuts: CutListCutDto[]
}

/** 1 phương án tối ưu của 1 loại cây. Bản xem trước (QUOTED) luôn có 2 phương án: [Option 1, Option 2] */
export class CutListOptionDto {
  @ApiProperty({
    enum: CutOptimizationStrategy,
    example: CutOptimizationStrategy.PRIORITIZE_REUSABLE_OFFCUTS,
    description: 'MIN_STOCK_BARS = Option 1 (vắt kiệt) | PRIORITIZE_REUSABLE_OFFCUTS = Option 2 (gom phôi)',
  })
  strategy: CutOptimizationStrategy

  @ApiProperty({
    example: true,
    description:
      'false = phương án này không áp dụng được cho loại cây này (Option 2 không ra được phôi nào, hoặc chưa nhập ' +
      'pieceAllowanceMm > 0), xem notice. Khi đó số liệu chỉ là của Option 1, FE nên làm xám và không cho chọn. Option 1 luôn true',
  })
  isAvailable: boolean

  @ApiProperty({ example: false, description: 'true = phương án đang được dùng làm sơ đồ của loại cây này' })
  isSelected: boolean

  @ApiProperty({
    type: String,
    nullable: true,
    example: null,
    description: 'Lý do không khả dụng (Option 2 không ra phôi / chưa nhập số dư), ngược lại null',
  })
  notice: string | null

  @ApiProperty({ example: 2, description: 'Tổng số cây nguyên cần xuất kho theo phương án này' })
  totalStockBars: number

  @ApiProperty({ type: Number, example: 12.5, description: '% hao hụt theo phương án này' })
  wastePercentage: number

  @ApiProperty({ type: Number, example: 794, description: 'Tổng chiều dài phôi cất kho (mm). Option 1 luôn 0' })
  reusableOffcutTotalMm: number

  @ApiPropertyOptional({
    type: [CutListBarDto],
    description:
      'Sơ đồ cắt của phương án này. CHỈ có ở API chi tiết, API danh sách không trả để cho nhẹ. Sơ đồ đã chốt: chỉ phương án isSelected có cuttingPatterns',
  })
  cuttingPatterns?: CutListBarDto[]
}

/** Thông tin 1 loại cây, không kèm sơ đồ cắt (dùng cho danh sách) */
export class CutListPlanSummaryDto {
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d',
    description: 'ID bản ghi sơ đồ. null khi là bản xem trước (isPreview = true) vì chưa lưu DB',
  })
  id: string | null

  @ApiProperty({
    example: false,
    description:
      'true = BẢN XEM TRƯỚC: dự án còn QUOTED, hệ thống tính tại chỗ để xem số cây cần lấy, chưa lưu DB, ' +
      'chưa chốt sản xuất. false = sơ đồ chính thức đã lưu khi chốt sản xuất',
  })
  isPreview: boolean

  @ApiProperty({ example: 'f0e1d2c3-b4a5-6978-8695-a4b3c2d1e0f9', description: 'ID dự án' })
  projectId: string

  @ApiProperty({
    example: 'b2c3d4e5-f6a7-8b9c-0d1e-2f3a4b5c6d7e',
    description: 'ID loại cây (ProfileProductionRule). Dùng cho API chi tiết và API nhập phần méo',
  })
  ruleId: string

  @ApiProperty({ example: 'C3303', description: 'Mã cây nhôm cần lấy ra khỏi kho' })
  profileCode: string

  @ApiProperty({ example: 'Cánh cửa đi mở trong', description: 'Tên loại cây nhôm' })
  profileName: string

  @ApiProperty({
    enum: ['CASEMENT_DOOR', 'CASEMENT_WINDOW', 'FIXED_WINDOW'],
    nullable: true,
    example: 'CASEMENT_DOOR',
    description:
      'Loại cửa dùng cây này: CASEMENT_DOOR = cửa đi, CASEMENT_WINDOW = cửa sổ, FIXED_WINDOW = ô fix. ' +
      'null nếu loại cây đã bị xóa khỏi danh mục',
  })
  doorType: string | null

  @ApiProperty({
    enum: ['FRAME', 'SASH'],
    nullable: true,
    example: 'SASH',
    description:
      'Vai trò cây: FRAME = khung bao, SASH = cánh. Ô fix (FIXED_WINDOW) chỉ có FRAME, không bao giờ có SASH. ' +
      'null nếu loại cây đã bị xóa khỏi danh mục',
  })
  role: string | null

  @ApiProperty({
    enum: ['IN', 'OUT', 'NONE'],
    nullable: true,
    example: 'IN',
    description: 'Hướng mở: IN = mở trong, OUT = mở ngoài, NONE = dùng chung (khung bao, ô fix)',
  })
  supportedSwing: string | null

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 5800,
    description:
      'Chiều dài cây nguyên của loại cây này (mm). Thợ cắt dùng khi kiểm tra kho để biết cây dài bao nhiêu. null nếu loại cây đã bị xóa khỏi danh mục',
  })
  standardLengthMm: number | null

  @ApiProperty({
    example: true,
    description:
      'true = thợ cắt đã kiểm tra loại cây này, tức đã gọi PATCH .../:ruleId/trim (kể cả trimMm = 0); server tự ghi ProjectProfileTrim.isInspected = true, FE không gửi field này. false = chưa kiểm tra',
  })
  isTrimInspected: boolean

  @ApiProperty({
    example: 6,
    description: 'Tổng số THANH cần cắt của loại cây này trong dự án (đã cộng quantity của từng chi tiết)',
  })
  totalPieces: number

  @ApiProperty({
    example: 2,
    description:
      'Thứ tự cắt của loại cây này trong cả dự án, bắt đầu từ 1. ' +
      'Quy ước: cửa đi -> cửa sổ -> ô fix; trong mỗi loại cửa thì khung bao trước, cánh sau; cuối cùng theo mã cây',
  })
  cutSequence: number

  @ApiProperty({
    enum: CutOptimizationStrategy,
    example: CutOptimizationStrategy.MIN_STOCK_BARS,
    description: 'Chiến lược tối ưu được dùng để tạo sơ đồ cắt',
  })
  optimizationStrategy: CutOptimizationStrategy

  @ApiProperty({
    type: [CutListOptionDto],
    description:
      'So sánh 2 phương án của loại cây này. Bản xem trước (QUOTED): luôn có 2 phần tử [Option 1, Option 2]. ' +
      'Sơ đồ đã chốt: đọc từ cột optionComparison đã lưu lúc chốt (chỉ phương án isSelected có cuttingPatterns). Option 2 không khả dụng thì options[1].isAvailable = false kèm notice',
  })
  options: CutListOptionDto[]

  @ApiProperty({
    example: false,
    description:
      'true = chủ xưởng đang chọn Option 2 (PRIORITIZE_REUSABLE_OFFCUTS) nhưng số đo công trình không cắt ra được phôi nào ' +
      '(hoặc chưa nhập số dư), hệ thống đã dùng Option 1 (MIN_STOCK_BARS). Khi đó mọi bar có isReusableOffcut = false',
  })
  fellBackToMinBars: boolean

  @ApiProperty({
    type: String,
    nullable: true,
    example:
      'Số đo công trình này không cắt ra được phôi cất kho. Hệ thống đã tự động cắt vắt kiệt để tiết kiệm tiền vật tư cho xưởng!',
    description: 'Thông báo hiển thị cho chủ xưởng khi fellBackToMinBars = true, ngược lại null',
  })
  notice: string | null

  @ApiProperty({ example: 2, description: 'Tổng số CÂY nguyên (5800mm) cần xuất kho của loại cây này' })
  totalStockBars: number

  // Cột Decimal trong DB, nhưng TransformResponseInterceptor đã đổi thành số nên khai báo type: Number
  @ApiProperty({
    type: Number,
    example: 24.14,
    description:
      '% hao hụt / tổng chiều dài cây nguyên. MIN_STOCK_BARS tính mọi offcut; PRIORITIZE_REUSABLE_OFFCUTS chỉ tính offcut nhỏ hơn pieceAllowanceMm. Không bao gồm hao lưỡi cưa.',
  })
  wastePercentage: number

  @ApiProperty({
    type: Number,
    example: 3,
    description: 'Bề dày lưỡi cưa đã dùng để tính (mm). Đầu cắt 90° hao 3mm, đầu cắt 45° hao 4,2mm (3 + 1,2)',
  })
  kerfMm: number

  @ApiProperty({
    type: Number,
    example: 0,
    description:
      'Phần hỏng/méo thợ cắt đã gọt bỏ của loại cây này (mm), lấy từ ProjectProfileTrim khi kiểm tra lúc dự án QUOTED. 0 nếu chưa nhập hoặc cây tốt. Đã được trừ vào kết quả tối ưu',
  })
  trimMm: number

  @ApiProperty({
    type: Number,
    example: 700,
    description:
      'Số dư mong muốn của chủ xưởng (mm) đã dùng khi tính sơ đồ này (lấy từ pieceAllowanceMm của loại cây lúc chốt). 0 = không dùng',
  })
  pieceAllowanceMm: number

  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: '2026-10-20T08:30:00.000Z' })
  updatedAt: Date | null
}

/** Chi tiết 1 loại cây: gồm cả sơ đồ cắt từng cây */
export class CutListPlanResponseDto extends CutListPlanSummaryDto {
  @ApiProperty({
    type: [CutListBarDto],
    description: 'Sơ đồ cắt từng cây, thợ đứng máy cắt theo đây (theo thứ tự barIndex)',
  })
  cuttingPatterns: CutListBarDto[]

  @ApiProperty({ type: String, format: 'date-time', nullable: true, example: '2026-10-20T08:30:00.000Z' })
  createdAt: Date | null
}

/** Response bọc ngoài bởi TransformResponseInterceptor: { success, data } cho danh sách */
export class CutListPlanListEnvelopeDto {
  @ApiProperty({ example: true, description: 'Luôn = true khi thành công' })
  success: boolean

  @ApiProperty({
    type: [CutListPlanSummaryDto],
    description:
      'Mỗi phần tử là 1 loại cây nhôm, ĐÃ SẮP theo thứ tự cắt (cutSequence tăng dần). ' +
      'Dự án QUOTED chưa chốt: trả bản xem trước (isPreview = true). Mảng rỗng [] nếu chưa có chi tiết cắt nhôm',
  })
  data: CutListPlanSummaryDto[]
}

/** Response bọc ngoài cho API chi tiết và API nhập phần méo */
export class CutListPlanDetailEnvelopeDto {
  @ApiProperty({ example: true, description: 'Luôn = true khi thành công' })
  success: boolean

  @ApiProperty({ type: CutListPlanResponseDto })
  data: CutListPlanResponseDto
}
