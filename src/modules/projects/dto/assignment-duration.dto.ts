import { ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsInt, IsOptional, Max, Min } from 'class-validator'

export class AssignmentDurationDto {
  @ApiPropertyOptional({
    example: 24,
    description: 'Thời hạn tính bằng giờ. Giữ tương thích với request cũ; có thể kết hợp durationMinutes từ 0 đến 59.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(720)
  durationHours?: number

  @ApiPropertyOptional({
    example: 90,
    description:
      'Thời hạn tính bằng phút (1-43200). Có thể dùng riêng, hoặc làm phần phút 0-59 khi gửi kèm durationHours.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(43200)
  durationMinutes?: number
}
