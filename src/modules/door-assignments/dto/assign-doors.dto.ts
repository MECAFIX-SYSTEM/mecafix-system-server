import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsOptional,
  IsUUID,
  ValidateNested,
} from 'class-validator'
import { AssignmentDurationDto } from '../../projects/dto/assignment-duration.dto'

export class DoorAssignmentItemDto extends AssignmentDurationDto {
  @ApiProperty({ example: 'd6ff18a2-50d5-4176-82d2-64122744ca6f', description: 'ID bộ cửa' })
  @IsUUID('all')
  doorId: string

  @ApiProperty({ example: 'e5db1081-c751-4d53-9aeb-fc4709f06f32', description: 'ID thợ (ON_SITE_INSTALLER)' })
  @IsUUID('4')
  installerId: string

  @ApiPropertyOptional({
    example: '2026-12-05T08:00:00+07:00',
    description:
      'Giờ bắt đầu dự kiến (ISO 8601 kèm múi giờ). Bỏ trống thì server tự chọn: giữ khung giờ cũ nếu là giao lại, ' +
      'nếu không thì lấy mốc sớm nhất của giai đoạn (và nối tiếp sau việc trước đó của cùng thợ trong request này).',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  plannedStartAt?: string
}

export class AssignDoorsDto {
  @ApiProperty({ type: [DoorAssignmentItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => DoorAssignmentItemDto)
  assignments: DoorAssignmentItemDto[]

  @ApiPropertyOptional({
    example: false,
    description: 'true = chỉ kiểm tra và trả lịch dự kiến, KHÔNG ghi DB, KHÔNG gửi thông báo.',
  })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean
}
