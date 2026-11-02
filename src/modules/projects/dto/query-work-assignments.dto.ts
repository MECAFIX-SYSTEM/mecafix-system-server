import { Transform } from 'class-transformer'
import { IsBoolean, IsEnum, IsOptional, IsUUID } from 'class-validator'
import { TaskStatus, TaskType } from '@prisma/client'
import { ApiPropertyOptional } from '@nestjs/swagger'

export class QueryWorkAssignmentsDto {
  @ApiPropertyOptional({ example: 'project-uuid' })
  @IsOptional()
  @IsUUID('4')
  projectId?: string

  @ApiPropertyOptional({ example: 'worker-uuid' })
  @IsOptional()
  @IsUUID('4')
  assignedToId?: string

  @ApiPropertyOptional({ enum: TaskType })
  @IsOptional()
  @IsEnum(TaskType)
  taskType?: TaskType

  @ApiPropertyOptional({ enum: TaskStatus })
  @IsOptional()
  @IsEnum(TaskStatus)
  status?: TaskStatus

  @ApiPropertyOptional({ type: Boolean, description: 'Chỉ lấy task quá hạn' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => value === 'true')
  @IsBoolean()
  overdueOnly?: boolean
}
