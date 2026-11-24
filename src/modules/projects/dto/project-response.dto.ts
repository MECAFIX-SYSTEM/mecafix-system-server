import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { DiscountType, ProjectStatus, TaskStatus, TaskType, UserRole } from '@prisma/client'
import { FABRICATOR_WORK_STAGE_LABELS, FabricatorWorkStage } from './fabricator-work-stage.enum'

class AssignedWorkerResponseDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d' })
  id: string

  @ApiProperty({ example: 'Nguyễn Văn Thợ' })
  fullName: string

  @ApiProperty({ example: '0900000000' })
  phone: string

  @ApiProperty({ enum: UserRole })
  role: UserRole
}

class AssignedTaskResponseDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d' })
  id: string

  @ApiProperty({ enum: TaskType, example: TaskType.ON_SITE_INSTALLATION })
  taskType: TaskType

  @ApiProperty({ enum: TaskStatus, example: TaskStatus.IN_PROGRESS })
  status: TaskStatus

  @ApiProperty({ example: 1 })
  targetQuota: number

  @ApiProperty({ example: 0 })
  completedQuota: number

  @ApiPropertyOptional({ example: '2026-11-01T10:00:00.000Z' })
  assignedAt?: Date

  @ApiPropertyOptional({
    example: '2026-11-01T10:00:00.000Z',
    nullable: true,
    description: 'Giờ bắt đầu dự kiến của task (null với task cũ chưa có lịch)',
  })
  plannedStartAt?: Date | null

  @ApiPropertyOptional({ example: '2026-11-02T10:00:00.000Z', nullable: true })
  dueAt?: Date | null

  @ApiPropertyOptional({ example: '2026-11-01T11:00:00.000Z', nullable: true })
  startedAt?: Date | null

  @ApiPropertyOptional({ example: '2026-11-01T16:00:00.000Z', nullable: true })
  completedAt?: Date | null

  @ApiPropertyOptional({ example: false })
  isOverdue?: boolean

  @ApiPropertyOptional({
    example: false,
    description: 'true = đã quá giờ bắt đầu dự kiến (plannedStartAt) mà thợ vẫn chưa bấm bắt đầu',
  })
  isLateStart?: boolean

  @ApiPropertyOptional({
    enum: FabricatorWorkStage,
    description: 'Công đoạn hiện tại của task thợ cắt, được suy ra từ tiến độ kiểm tra/QC/cắt',
  })
  workStage?: FabricatorWorkStage

  @ApiPropertyOptional({ example: FABRICATOR_WORK_STAGE_LABELS[FabricatorWorkStage.CUTTING_ALUMINUM] })
  workStageLabel?: string

  @ApiPropertyOptional({
    description: 'Số lượng loại cây nhôm và thanh cắt đã kiểm tra, hoàn thành, QC đạt',
  })
  workStageProgress?: {
    totalProfileTypes: number
    inspectedProfileTypes: number
    materialQcPassedProfileTypes: number
    materialQcRejectedProfileTypes: number
    totalCutItems: number
    cutItemsCompleted: number
    cutItemsQcPassed: number
  }

  @ApiProperty({ type: AssignedWorkerResponseDto })
  assignedTo: AssignedWorkerResponseDto
}

export class ProjectResponseDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d' })
  id: string

  @ApiProperty({ example: 'PRJ-2026-001' })
  code: string

  @ApiProperty({ example: 'Biệt Thự Vườn Thảo Điền' })
  name: string

  @ApiProperty({ example: 'Nguyễn Văn Khách Hàng' })
  clientName: string

  @ApiProperty({ example: '0987654321' })
  clientPhone: string

  @ApiProperty({ example: '12 Đường Số 8, Thảo Điền, TP. Thủ Đức' })
  clientAddress: string

  @ApiPropertyOptional({ example: 'XINGFA_65', description: 'Hệ nhôm gợi ý; hệ thực tế được chọn theo từng cửa.' })
  system?: string

  @ApiPropertyOptional({ example: 'Đen nhám', nullable: true })
  aluminumColor?: string | null

  @ApiPropertyOptional({
    example: '2026-11-25T02:00:00.000Z',
    nullable: true,
    description: 'Ngày hẹn đo (ngày tạo <= hẹn đo < hẹn thi công < bàn giao)',
  })
  surveyScheduledAt?: Date | null

  @ApiPropertyOptional({
    example: '2026-12-05T01:00:00.000Z',
    nullable: true,
    description: 'Ngày hẹn thi công',
  })
  installScheduledAt?: Date | null

  @ApiPropertyOptional({ example: '2026-12-15T10:00:00.000Z', nullable: true, description: 'Ngày bàn giao dự kiến' })
  expectedDeliveryAt?: Date | null

  @ApiProperty({ enum: ProjectStatus, example: ProjectStatus.SURVEYING })
  status: ProjectStatus

  @ApiProperty({ example: 42.5, description: 'Tổng diện tích cửa công trình (m2)' })
  totalAreaM2: number

  @ApiPropertyOptional({ example: 2500000, description: 'Đơn giá trung bình theo m2' })
  unitPricePerM2?: number

  @ApiPropertyOptional({ example: 106250000, description: 'Giá gốc dự toán ban đầu trước khi giảm giá (VNĐ)' })
  subtotalQuoted?: number

  @ApiPropertyOptional({ enum: DiscountType, nullable: true, description: 'Hình thức giảm giá' })
  discountType?: DiscountType | null

  @ApiPropertyOptional({ example: 5, description: 'Giá trị giảm nhập vào (% hoặc VNĐ)' })
  discountValue?: number

  @ApiPropertyOptional({ example: 5312500, description: 'Số tiền giảm giá thực tế (VNĐ)' })
  discountAmount?: number

  @ApiPropertyOptional({ example: 'Khách hàng thân thiết', nullable: true, description: 'Lý do áp dụng khuyến mãi' })
  discountReason?: string | null

  @ApiPropertyOptional({ example: 'Chủ xưởng duyệt', nullable: true, description: 'Ghi chú khuyến mãi' })
  discountNote?: string | null

  @ApiPropertyOptional({
    example: '2026-11-20T10:00:00.000Z',
    nullable: true,
    description: 'Thời điểm áp dụng khuyến mãi',
  })
  discountAppliedAt?: Date | null

  @ApiPropertyOptional({
    example: 100937500,
    description: 'Tổng giá tiền báo giá cuối cùng khách phải trả sau khi giảm giá (VNĐ)',
  })
  totalQuoted?: number

  @ApiPropertyOptional({ example: 25000000, description: 'Số tiền khách đã đặt cọc cho công trình (VNĐ)' })
  depositPaid?: number

  @ApiPropertyOptional({
    example: 25000000,
    nullable: true,
    description: 'Số tiền cọc do QC tải lên đang chờ chủ xưởng duyệt (VNĐ)',
  })
  pendingDepositPaid?: number | null

  @ApiPropertyOptional({
    example: 75937500,
    description: 'Số tiền sau cùng còn lại khách phải thanh toán (Tổng tiền các bộ cửa trừ khuyến mãi trừ tiền cọc)',
  })
  remainingAmount?: number

  @ApiPropertyOptional({
    example: 'Khách đổi thiết kế không làm nữa',
    nullable: true,
    description: 'Lý do hủy đơn hàng',
  })
  cancelReason?: string | null

  @ApiPropertyOptional({
    example: '2026-11-24T10:00:00.000Z',
    nullable: true,
    description: 'Thời điểm hủy đơn hàng',
  })
  cancelledAt?: Date | null

  @ApiPropertyOptional({
    example: 2000000,
    description: 'Số tiền xưởng đã hoàn cọc lại cho khách (VNĐ)',
  })
  refundAmount?: number

  @ApiPropertyOptional({
    example: 'Đã kiểm tra kích thước lọt lòng',
    description: 'Ghi chú kỹ thuật khi phê duyệt sản xuất',
  })
  technicalNote?: string

  @ApiPropertyOptional({
    type: AssignedWorkerResponseDto,
    description: 'Thợ đo được phân công trực tiếp cho công trình',
  })
  assignedTo?: AssignedWorkerResponseDto | null

  @ApiPropertyOptional({
    type: AssignedWorkerResponseDto,
    description: 'Thợ cắt được phân công trực tiếp cho công trình',
  })
  assignedFabricator?: AssignedWorkerResponseDto | null

  @ApiPropertyOptional({
    type: [AssignedWorkerResponseDto],
    description: 'Nhóm thợ lắp được phân công trực tiếp cho công trình',
  })
  assignedInstallers?: AssignedWorkerResponseDto[]

  @ApiPropertyOptional({ type: [AssignedTaskResponseDto] })
  tasks?: AssignedTaskResponseDto[]

  @ApiProperty({ example: '2026-09-24T10:00:00.000Z' })
  createdAt: Date

  @ApiProperty({ example: '2026-09-24T10:00:00.000Z' })
  updatedAt: Date
}
