import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsDateString, IsOptional, IsUUID } from 'class-validator'

export class PreviewSurveySlotDto {
  @ApiProperty({
    example: '2026-11-25T09:00:00+07:00',
    description: 'Giờ hẹn đo cần xem trước (ISO 8601 kèm múi giờ). Khi gọi GET nhớ encode dấu + thành %2B.',
  })
  @IsDateString({ strict: true })
  surveyAt: string

  @ApiPropertyOptional({
    example: '2026-12-15T17:00:00+07:00',
    description: 'Giờ bàn giao dự kiến (tùy chọn). Phải sau surveyAt + thời gian khóa ca đo.',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  expectedDeliveryAt?: string

  @ApiPropertyOptional({
    description: 'ID dự án đang xem lại: bỏ qua ca đo của chính dự án này và ưu tiên giữ thợ / QC hiện tại.',
  })
  @IsOptional()
  @IsUUID('all')
  projectId?: string
}
