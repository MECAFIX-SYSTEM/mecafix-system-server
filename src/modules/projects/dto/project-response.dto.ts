import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { ProjectStatus } from '@prisma/client'

export class ProjectResponseDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d' })
  id: string

  @ApiProperty({ example: 'PRJ-2026-001' })
  code: string

  @ApiProperty({ example: 'Biệt Thự Vườn Thảo Điền' })
  name: string

  @ApiProperty({ example: 'Anh Hoàng Khách Hàng' })
  clientName: string

  @ApiProperty({ example: '0987654321' })
  clientPhone: string

  @ApiProperty({ example: '12 Đường Số 8, Thảo Điền, TP. Thủ Đức' })
  clientAddress: string

  @ApiProperty({ enum: ProjectStatus, example: ProjectStatus.SURVEYING })
  status: ProjectStatus

  @ApiProperty({ example: 42.5, description: 'Tổng diện tích cửa công trình (m2)' })
  totalAreaM2: number

  @ApiPropertyOptional({
    example: 'Đã kiểm tra kích thước lọt lòng và trừ hèm chuẩn',
    description: 'Ghi chú kỹ thuật khi duyệt sản xuất',
  })
  technicalNote?: string

  @ApiProperty({ example: '2026-09-24T10:00:00.000Z' })
  createdAt: Date

  @ApiProperty({ example: '2026-09-24T10:00:00.000Z' })
  updatedAt: Date
}
