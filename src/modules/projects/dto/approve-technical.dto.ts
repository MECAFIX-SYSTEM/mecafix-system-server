import { ApiPropertyOptional } from '@nestjs/swagger'
import { IsOptional, IsString } from 'class-validator'

export class ApproveTechnicalDto {
  @ApiPropertyOptional({
    example: 'Đã chốt bản vẽ kính cường lực 8mm, nhôm Xingfa màu xám ghi. Cho phép ra phôi.',
    description: 'Ghi chú kỹ thuật hoặc lưu ý gia công từ Chủ xưởng/Kỹ thuật trưởng',
  })
  @IsOptional()
  @IsString()
  technicalNote?: string
}
