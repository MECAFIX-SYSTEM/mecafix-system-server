import { ApiPropertyOptional } from '@nestjs/swagger'
import { IsEnum, IsOptional, IsString } from 'class-validator'

export enum QcOverviewTab {
  ALL = 'all',
  IN_PROGRESS = 'in_progress',
  UPCOMING = 'upcoming',
  COMPLETED = 'completed',
}

export class QueryQcOverviewDto {
  @ApiPropertyOptional({
    description:
      'Lọc theo nhóm tiến độ QC: all (Tất cả), in_progress (Đang duyệt), upcoming (Sắp duyệt), completed (Đã duyệt)',
    enum: QcOverviewTab,
    default: QcOverviewTab.ALL,
  })
  @IsOptional()
  @IsEnum(QcOverviewTab)
  tab?: QcOverviewTab = QcOverviewTab.ALL

  @ApiPropertyOptional({
    description: 'Tìm kiếm theo mã dự án, tên dự án, tên khách hàng hoặc SĐT khách',
    example: 'PRJ-2026',
  })
  @IsOptional()
  @IsString()
  search?: string
}
