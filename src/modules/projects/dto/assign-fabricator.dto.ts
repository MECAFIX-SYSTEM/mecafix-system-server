import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsDateString, IsOptional, IsUUID } from 'class-validator'
import { AssignmentDurationDto } from './assignment-duration.dto'

export class AssignFabricatorDto extends AssignmentDurationDto {
  @ApiProperty({
    example: 'e5db1081-c751-4d53-9aeb-fc4709f06f32',
    description: 'ID tài khoản đang hoạt động với role WORKSHOP_FABRICATOR',
  })
  @IsUUID('4', { message: 'fabricatorId phải là UUID hợp lệ' })
  fabricatorId: string

  @ApiPropertyOptional({
    example: '2026-11-26T08:00:00+07:00',
    description:
      'Giờ bắt đầu dự kiến (ISO 8601 kèm múi giờ), không được ở quá khứ. Bỏ trống = bắt đầu ngay. dueAt = plannedStartAt + thời hạn.',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  plannedStartAt?: string
}
