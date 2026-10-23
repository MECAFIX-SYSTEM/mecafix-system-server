/**
 * adjust-trim.dto.ts - DỮ LIỆU THỢ CẮT GỬI LÊN KHI NHẬP PHẦN HỎNG / MÉO
 *
 * Khi dự án còn QUOTED, thợ cắt kiểm tra cây nhôm trong kho. Loại cây nào hỏng đầu thì gọt bỏ
 * rồi nhập số mm đã bỏ (THEO TỪNG LOẠI CÂY, ruleId nằm trên URL).
 * Hệ thống lấy chiều dài chuẩn (standardLengthMm) trừ số này, rồi chạy lại thuật toán cho loại cây đó.
 *
 * main.ts đã bật ValidationPipe với whitelist + forbidNonWhitelisted nên gửi field lạ sẽ bị lỗi 400.
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator'

export class AdjustTrimDto {
  @ApiProperty({
    example: 50,
    minimum: 0,
    maximum: 500,
    description:
      'Phần hỏng/méo thợ cắt đã gọt bỏ ở đầu cây (mm), của RIÊNG loại cây trên URL. Chiều dài khả dụng = chiều dài chuẩn - số này (VD 5800 - 50 = 5750). Nhập 0 nếu cây tốt',
  })
  @Type(() => Number)
  @IsNumber({}, { message: 'trimMm phải là số' })
  @Min(0, { message: 'trimMm không được âm' })
  @Max(500, { message: 'trimMm tối đa 500mm' })
  trimMm: number

  @ApiPropertyOptional({
    example: 'Đầu cây bị móp khi vận chuyển',
    maxLength: 500,
    description: 'Ghi chú tình trạng hỏng (tùy chọn, tối đa 500 ký tự)',
  })
  @IsOptional()
  @IsString({ message: 'note phải là chuỗi' })
  @MaxLength(500, { message: 'note tối đa 500 ký tự' })
  note?: string
}
