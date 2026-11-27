import { ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsDateString, IsEnum, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator'
import { UserRole } from '@prisma/client'

export enum CheckInEvidenceSourceType {
  WORKER_TASK = 'WORKER_TASK',
  QC_STAGE = 'QC_STAGE',
  DOOR_SURVEY = 'DOOR_SURVEY',
}

export class QueryCheckInEvidenceDto {
  @ApiPropertyOptional({ description: 'Lọc theo ID công trình (UUID)' })
  @IsOptional()
  @IsUUID('4')
  projectId?: string

  @ApiPropertyOptional({ description: 'Lọc theo ID nhân viên hoặc QC (UUID)' })
  @IsOptional()
  @IsUUID('4')
  userId?: string

  @ApiPropertyOptional({
    enum: [UserRole.SURVEYOR, UserRole.WORKSHOP_FABRICATOR, UserRole.ON_SITE_INSTALLER, UserRole.QC_INSPECTOR],
    description: 'Lọc theo vai trò nhân sự',
  })
  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole

  @ApiPropertyOptional({
    enum: CheckInEvidenceSourceType,
    description: 'Lọc theo loại minh chứng: WORKER_TASK | QC_STAGE | DOOR_SURVEY',
  })
  @IsOptional()
  @IsEnum(CheckInEvidenceSourceType)
  sourceType?: CheckInEvidenceSourceType

  @ApiPropertyOptional({ example: '2026-11-01T00:00:00.000Z', description: 'Từ thời điểm (ISO-8601)' })
  @IsOptional()
  @IsDateString()
  fromDate?: string

  @ApiPropertyOptional({ example: '2026-11-30T23:59:59.999Z', description: 'Đến thời điểm (ISO-8601)' })
  @IsOptional()
  @IsDateString()
  toDate?: string

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20
}
