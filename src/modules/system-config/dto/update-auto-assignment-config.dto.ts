import { ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator'

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/

/**
- Chỉ gửi field cần đổi. main.ts bật whitelist + forbidNonWhitelisted nên field lạ sẽ bị 400.
- Hai tỷ lệ phần trăm: gửi 1 bên thì bên còn lại tự bù cho đủ 100%.
 */
export class UpdateAutoAssignmentConfigDto {
  // ---- 1. Tỷ lệ chia quỹ thời gian ----
  @ApiPropertyOptional({
    example: 60,
    description: '% thời gian Sản xuất (1-99). Bên Thi công tự bù = 100 - giá trị này.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(99)
  manufacturingPercent?: number

  @ApiPropertyOptional({
    example: 40,
    description: '% thời gian Thi công (1-99). Bên Sản xuất tự bù = 100 - giá trị này.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(99)
  installationPercent?: number

  // ---- 2. Định mức quy mô đơn ----
  @ApiPropertyOptional({ example: 4, description: 'Đơn nhỏ: từ 1 đến N bộ cửa' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  smallOrderMaxDoors?: number

  @ApiPropertyOptional({ example: 10, description: 'Đơn vừa: từ (đơn nhỏ + 1) đến N bộ cửa. Trên N là đơn lớn.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2)
  @Max(1000)
  mediumOrderMaxDoors?: number

  @ApiPropertyOptional({ example: 48, description: 'Số giờ tối thiểu cho đơn nhỏ (48h = 2 ngày)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2000)
  smallOrderMinHours?: number

  @ApiPropertyOptional({ example: 96, description: 'Số giờ tối thiểu cho đơn vừa (96h = 4 ngày)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2000)
  mediumOrderMinHours?: number

  @ApiPropertyOptional({ example: 144, description: 'Số giờ tối thiểu cho đơn lớn (144h = 6 ngày)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2000)
  largeOrderMinHours?: number

  // ---- 3. Đo đạc, nhân sự, cảnh báo ----
  @ApiPropertyOptional({ example: 180, description: 'Thời gian khóa 1 ca đo (phút), mặc định 180 = 3 tiếng' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(15)
  @Max(720)
  surveySlotLockMinutes?: number

  @ApiPropertyOptional({
    example: 240,
    description: 'Thời gian khóa 1 ca thi công (phút), mặc định 240 = 4 tiếng. Dùng để cảnh báo trùng ca.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(15)
  @Max(720)
  installSlotLockMinutes?: number

  @ApiPropertyOptional({ example: 1, description: 'Số QC tối thiểu trực tại xưởng khi có dự án MANUFACTURING' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(50)
  minQcOnWorkshop?: number

  @ApiPropertyOptional({ example: 25, description: 'Ngưỡng cảnh báo "Sắp tới hạn" (% quỹ giờ còn lại của chặng)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(99)
  nearDeadlinePercent?: number

  // ---- 4. Khung giờ hành chính ----
  @ApiPropertyOptional({ example: '08:00', description: 'Giờ bắt đầu ca (HH:mm)' })
  @IsOptional()
  @IsString()
  @Matches(HHMM, { message: 'workDayStart phải có dạng HH:mm (00:00 - 23:59)' })
  workDayStart?: string

  @ApiPropertyOptional({ example: '17:30', description: 'Giờ kết thúc ca (HH:mm)' })
  @IsOptional()
  @IsString()
  @Matches(HHMM, { message: 'workDayEnd phải có dạng HH:mm (00:00 - 23:59)' })
  workDayEnd?: string

  @ApiPropertyOptional({
    example: 60,
    description:
      'Chốt sản xuất trong N phút trước giờ hết ca thì báo chủ xưởng việc sẽ làm từ ca sau (0 = tắt). Phải nhỏ hơn độ dài một ca.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(480)
  shiftEndWarningMinutes?: number
}
