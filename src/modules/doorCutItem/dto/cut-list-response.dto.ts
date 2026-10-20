/**
 * cut-list-response.dto.ts - MÔ TẢ RESPONSE TRẢ VỀ CHO FE TRÊN SWAGGER
 *
 * Các class này KHÔNG dùng để validate, chỉ để Swagger hiển thị rõ API trả về những field nào.
 *
 * Cấu trúc lồng nhau, từ trong ra ngoài:
 *   CutListCutDto                  1 thanh cắt
 *   CutListBarDto                  1 cây nguyên chứa nhiều thanh
 *   CutListPlanSummaryDto          1 loại cây, KHÔNG có cuttingPatterns (dùng cho danh sách)
 *   CutListPlanResponseDto         1 loại cây, CÓ cuttingPatterns (dùng cho chi tiết)
 *   CutListPlanListEnvelopeDto     { success, data: Summary[] }
 *   CutListPlanDetailEnvelopeDto   { success, data: Plan }
 */
import { ApiProperty } from '@nestjs/swagger'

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
    example: 4.2,
    description: 'Hao phí lưỡi cưa tính cho thanh này (mm): 3 nếu cắt vuông, 4,2 nếu có đầu cắt 45°',
  })
  lossMm: number
}

/** 1 cây nhôm nguyên và các thanh cắt ra từ nó */
export class CutListBarDto {
  @ApiProperty({ example: 1, description: 'Thứ tự cây (bắt đầu từ 1)' })
  barIndex: number

  @ApiProperty({ example: 5800, description: 'Chiều dài cây nguyên (mm)' })
  stockLength: number

  @ApiProperty({ example: 0, description: 'Đầu cây bỏ đi vì méo (mm). 0 nếu cây thẳng' })
  trimMm: number

  @ApiProperty({ example: 16.8, description: 'Tổng hao phí lưỡi cưa trên cây này (mm)' })
  kerfLossMm: number

  @ApiProperty({ example: 183.2, description: 'Đoạn dư còn lại ở cuối cây sau khi cắt hết (mm), có thể tận dụng' })
  offcutMm: number

  @ApiProperty({
    example: 200,
    description: 'Tổng hao hụt (mm) = chiều dài cây - tổng chiều dài các thanh = trimMm + kerfLossMm + offcutMm',
  })
  waste: number

  @ApiProperty({ type: [CutListCutDto], description: 'Các thanh cắt từ cây này' })
  cuts: CutListCutDto[]
}

/** Thông tin 1 loại cây, không kèm sơ đồ cắt (dùng cho danh sách) */
export class CutListPlanSummaryDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d' })
  id: string

  @ApiProperty({ example: 'f0e1d2c3-b4a5-6978-8695-a4b3c2d1e0f9', description: 'ID dự án' })
  projectId: string

  @ApiProperty({
    example: 'b2c3d4e5-f6a7-8b9c-0d1e-2f3a4b5c6d7e',
    description: 'ID loại cây (ProfileProductionRule). Dùng cho API chi tiết và API nhập phần méo',
  })
  ruleId: string

  @ApiProperty({ example: 'C3303', description: 'Mã cây nhôm' })
  profileCode: string

  @ApiProperty({ example: 'Cánh cửa đi mở trong', description: 'Tên loại cây nhôm' })
  profileName: string

  @ApiProperty({ example: 2, description: 'Tổng số cây nguyên cần xuất kho của loại cây này' })
  totalStockBars: number

  // Cột Decimal trong DB, nhưng TransformResponseInterceptor đã đổi thành số nên khai báo type: Number
  @ApiProperty({ type: Number, example: 24.14, description: '% hao hụt trên tổng chiều dài các cây xuất kho' })
  wastePercentage: number

  @ApiProperty({ type: Number, example: 3, description: 'Bề dày lưỡi cưa đã dùng để tính (mm)' })
  kerfMm: number

  @ApiProperty({
    type: Number,
    example: 0,
    description: 'Phần méo thợ cắt đã nhập cho loại cây này (mm). 0 nếu chưa nhập hoặc cây thẳng',
  })
  trimMm: number

  @ApiProperty({ type: String, format: 'date-time', example: '2026-10-20T08:30:00.000Z' })
  updatedAt: Date
}

/** Chi tiết 1 loại cây: gồm cả sơ đồ cắt từng cây */
export class CutListPlanResponseDto extends CutListPlanSummaryDto {
  @ApiProperty({ type: [CutListBarDto], description: 'Sơ đồ cắt từng cây, thợ đứng máy cắt theo đây' })
  cuttingPatterns: CutListBarDto[]

  @ApiProperty({ type: String, format: 'date-time', example: '2026-10-20T08:30:00.000Z' })
  createdAt: Date
}

/** Response bọc ngoài bởi TransformResponseInterceptor: { success, data } cho danh sách */
export class CutListPlanListEnvelopeDto {
  @ApiProperty({ example: true, description: 'Luôn = true khi thành công' })
  success: boolean

  @ApiProperty({
    type: [CutListPlanSummaryDto],
    description: 'Mỗi phần tử là 1 loại cây nhôm. Mảng rỗng [] nếu dự án chưa chốt sản xuất',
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
