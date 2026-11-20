import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { AluminumSystem, ProjectStatus, TaskStatus, TaskType, UserRole } from '@prisma/client'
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

  @ApiPropertyOptional({ example: '2026-11-02T10:00:00.000Z', nullable: true })
  dueAt?: Date | null

  @ApiPropertyOptional({ example: '2026-11-01T11:00:00.000Z', nullable: true })
  startedAt?: Date | null

  @ApiPropertyOptional({ example: '2026-11-01T16:00:00.000Z', nullable: true })
  completedAt?: Date | null

  @ApiPropertyOptional({ example: false })
  isOverdue?: boolean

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

  @ApiPropertyOptional({ enum: AluminumSystem, description: 'Hệ nhôm gợi ý; hệ thực tế được chọn theo từng cửa.' })
  system?: AluminumSystem

  @ApiPropertyOptional({ example: 'Đen nhám', nullable: true })
  aluminumColor?: string | null

  @ApiPropertyOptional({ example: '2026-12-15T10:00:00.000Z', nullable: true })
  expectedDeliveryAt?: Date | null

  @ApiProperty({ enum: ProjectStatus, example: ProjectStatus.SURVEYING })
  status: ProjectStatus

  @ApiProperty({ example: 42.5, description: 'Tổng diện tích cửa công trình (m2)' })
  totalAreaM2: number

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
