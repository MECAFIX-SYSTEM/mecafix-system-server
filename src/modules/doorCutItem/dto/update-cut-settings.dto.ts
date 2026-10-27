/**
 * update-cut-settings.dto.ts - CHỦ XƯỞNG CHỈNH LƯỠI CƯA / SỐ DƯ MONG MUỐN CỦA 1 LOẠI CÂY
 *
 * Áp dụng riêng cho loại cây (ruleId trên URL) của dự án đang QUOTED.
 * Gửi ít nhất 1 field. Field không gửi thì giữ nguyên.
 */
import { ApiPropertyOptional } from '@nestjs/swagger'
import { CutOptimizationStrategy } from '@prisma/client'
import { Type } from 'class-transformer'
import { IsEnum, IsNumber, IsOptional, Max, Min } from 'class-validator'
import { MAX_ALLOWANCE_MM } from '../../aluminum-profiles/dto/create-aluminum-profile.dto'

export const MAX_KERF_MM = 10

export class UpdateCutSettingsDto {
  @ApiPropertyOptional({
    enum: CutOptimizationStrategy,
    example: CutOptimizationStrategy.MIN_STOCK_BARS,
    description:
      'Option chủ xưởng chọn cho riêng loại cây trên URL. Lấy từ options[].strategy của GET /cut-list: ' +
      'MIN_STOCK_BARS (Option 1) hoặc PRIORITIZE_REUSABLE_OFFCUTS (Option 2). Option 2 chỉ ra phôi khi pieceAllowanceMm > 0',
  })
  @IsOptional()
  @IsEnum(CutOptimizationStrategy, { message: 'optimizationStrategy không hợp lệ' })
  optimizationStrategy?: CutOptimizationStrategy

  @ApiPropertyOptional({
    example: 4,
    minimum: 0,
    maximum: MAX_KERF_MM,
    description: 'Bề dày lưỡi cưa (mm) cho RIÊNG loại cây trên URL. Mặc định 3. Đầu cắt 45° hao thêm 1,2mm',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 1 }, { message: 'kerfMm phải là số, tối đa 1 chữ số thập phân' })
  @Min(0, { message: 'kerfMm không được âm' })
  @Max(MAX_KERF_MM, { message: `kerfMm tối đa ${MAX_KERF_MM}mm` })
  kerfMm?: number

  @ApiPropertyOptional({
    example: 500,
    minimum: 0,
    maximum: MAX_ALLOWANCE_MM,
    description: 'Số dư mong muốn cuối mỗi cây (mm) cho RIÊNG loại cây trên URL. 0 = chỉ cắt kín nhất',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'pieceAllowanceMm phải là số, tối đa 2 chữ số thập phân' })
  @Min(0, { message: 'pieceAllowanceMm không được âm' })
  @Max(MAX_ALLOWANCE_MM, { message: `pieceAllowanceMm tối đa ${MAX_ALLOWANCE_MM}mm` })
  pieceAllowanceMm?: number
}
