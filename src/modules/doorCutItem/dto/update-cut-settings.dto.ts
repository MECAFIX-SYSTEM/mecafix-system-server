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
      'Cả 2 chiến lược đều ra số cây ít nhất, chỉ khác cách tính hao phí. MIN_STOCK_BARS: mọi đoạn dư là hao phí. PRIORITIZE_REUSABLE_OFFCUTS: đoạn dư >= pieceAllowanceMm là phôi giữ lại (không tính hao phí), đoạn dư nhỏ hơn mới tính hao phí',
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
    description:
      'Số dư mong muốn cuối mỗi cây (mm) cho RIÊNG loại cây trên URL. Chỉ dùng với PRIORITIZE_REUSABLE_OFFCUTS: đoạn dư >= số này là phôi giữ lại, nhỏ hơn thì tính hao phí. 0 = không dùng',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'pieceAllowanceMm phải là số, tối đa 2 chữ số thập phân' })
  @Min(0, { message: 'pieceAllowanceMm không được âm' })
  @Max(MAX_ALLOWANCE_MM, { message: `pieceAllowanceMm tối đa ${MAX_ALLOWANCE_MM}mm` })
  pieceAllowanceMm?: number
}
