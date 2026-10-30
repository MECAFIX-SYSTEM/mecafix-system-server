import { ApiPropertyOptional } from '@nestjs/swagger'
import { IsOptional, IsString } from 'class-validator'

export class CompleteHandoverDto {
  @ApiPropertyOptional({
    description: 'Ghi chú tổng kết bàn giao công trình (tùy chọn)',
    example: 'Công trình đã hoàn tất vệ sinh và bàn giao đầy đủ cho bộ phận liên quan đúng tiến độ.',
  })
  @IsOptional()
  @IsString()
  note?: string
}
