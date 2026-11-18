/**
 * bulk-adjust-trim.dto.ts - THỢ CẮT KIỂM TRA NHIỀU LOẠI CÂY NHÔM TRONG 1 LẦN GỌI
 *
 * Mỗi phần tử giống body của PATCH /cut-list/:ruleId/trim nhưng có thêm ruleId.
 * Hỗ trợ 2 cách:
 *   - bars[]: kiểm tra TỪNG CÂY riêng (barIndex + trimMm). Không gửi cùng trimMm.
 *   - trimMm: áp dụng cùng 1 số méo cho MỌI cây hiện có của loại (tương thích cũ).
 * Cây tốt gửi trimMm = 0 để được ghi nhận là đã kiểm tra.
 * main.ts bật whitelist + forbidNonWhitelisted nên gửi field lạ sẽ bị lỗi 400.
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator'

/** Thông tin 1 cây cụ thể (dùng trong bulk, cấu trúc giống BarTrimDto) */
export class BulkBarTrimDto {
  @ApiProperty({
    example: 2,
    minimum: 1,
    maximum: 100,
    description: 'Cây số mấy của loại này (bắt đầu từ 1)',
  })
  @Type(() => Number)
  @IsInt({ message: 'barIndex phải là số nguyên' })
  @Min(1, { message: 'barIndex bắt đầu từ 1' })
  @Max(100, { message: 'barIndex tối đa 100' })
  barIndex: number

  @ApiProperty({
    example: 50,
    minimum: 0,
    maximum: 500,
    description: 'Phần méo thợ cắt đã gọt bỏ ở đầu RIÊNG cây này (mm). Nhập 0 nếu cây tốt',
  })
  @Type(() => Number)
  @IsNumber({}, { message: 'trimMm phải là số' })
  @Min(0, { message: 'trimMm không được âm' })
  @Max(500, { message: 'trimMm tối đa 500mm' })
  trimMm: number

  @ApiPropertyOptional({ example: 'Đầu cây bị móp', maxLength: 500, description: 'Ghi chú tình trạng cây này' })
  @IsOptional()
  @IsString({ message: 'note phải là chuỗi' })
  @MaxLength(500, { message: 'note tối đa 500 ký tự' })
  note?: string
}

export class BulkAdjustTrimItemDto {
  @ApiProperty({ example: 'b2c3d4e5-f6a7-8b9c-0d1e-2f3a4b5c6d7e', description: 'ID loại cây (ruleId)' })
  @IsUUID('all', { message: 'ruleId phải là UUID hợp lệ' })
  ruleId: string

  @ApiPropertyOptional({
    type: [BulkBarTrimDto],
    description: 'Kiểm tra TỪNG CÂY: mỗi phần tử là 1 cây (barIndex + trimMm). Không gửi cùng trimMm.',
  })
  @IsOptional()
  @IsArray({ message: 'bars phải là mảng' })
  @ArrayMinSize(1, { message: 'bars phải có ít nhất 1 cây' })
  @ArrayMaxSize(100, { message: 'bars tối đa 100 cây mỗi lần' })
  @ValidateNested({ each: true })
  @Type(() => BulkBarTrimDto)
  bars?: BulkBarTrimDto[]

  @ApiPropertyOptional({
    example: 0,
    minimum: 0,
    maximum: 500,
    description: 'Tương thích cũ: áp dụng cùng 1 số méo cho MỌI cây hiện có của loại. Không gửi cùng bars.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'trimMm phải là số' })
  @Min(0, { message: 'trimMm không được âm' })
  @Max(500, { message: 'trimMm tối đa 500mm' })
  trimMm?: number

  @ApiPropertyOptional({ example: 'Đầu cây bị móp khi vận chuyển', maxLength: 500 })
  @IsOptional()
  @IsString({ message: 'note phải là chuỗi' })
  @MaxLength(500, { message: 'note tối đa 500 ký tự' })
  note?: string
}

export class BulkAdjustTrimDto {
  @ApiProperty({ type: [BulkAdjustTrimItemDto], description: 'Danh sách loại cây kiểm tra (tối đa 100)' })
  @IsArray()
  @ArrayMinSize(1, { message: 'Phải có ít nhất một loại cây' })
  @ArrayMaxSize(100, { message: 'Tối đa 100 loại cây mỗi lần' })
  @ValidateNested({ each: true })
  @Type(() => BulkAdjustTrimItemDto)
  items: BulkAdjustTrimItemDto[]
}
