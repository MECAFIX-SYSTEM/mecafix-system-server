import { IsEnum, IsNotEmpty, IsOptional, IsString } from 'class-validator'
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { NotificationType } from '../schemas/notification.schema'

export class CreateNotificationDto {
  @ApiProperty({ description: 'Tiêu đề thông báo' })
  @IsString()
  @IsNotEmpty()
  title: string

  @ApiProperty({ description: 'Nội dung chi tiết thông báo' })
  @IsString()
  @IsNotEmpty()
  content: string

  @ApiProperty({ enum: NotificationType, default: NotificationType.GENERAL })
  @IsEnum(NotificationType)
  @IsNotEmpty()
  type: NotificationType

  @ApiPropertyOptional({ description: 'Loại thực thể: Project | QcTicket | DoorCutItem' })
  @IsString()
  @IsOptional()
  referenceType?: string

  @ApiPropertyOptional({ description: 'ID thực thể liên quan' })
  @IsString()
  @IsOptional()
  referenceId?: string

  @ApiPropertyOptional({ description: 'Metadata bổ sung để FE điều hướng: projectId, stage,...' })
  @IsOptional()
  metadata?: Record<string, any>
}
