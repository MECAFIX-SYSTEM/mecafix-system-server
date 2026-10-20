/**
 * adjust-trim.dto.ts - DỮ LIỆU THỢ CẮT GỬI LÊN KHI NHẬP PHẦN MÉO
 *
 * Khi nhôm nhập về bị méo đầu, thợ cắt tỉa bỏ phần méo rồi nhập số mm đã bỏ.
 * Hệ thống lấy chiều dài chuẩn (standardLengthMm = 5800) trừ số này, rồi chạy lại thuật toán cho loại cây đó.
 *
 * main.ts đã bật ValidationPipe với whitelist + forbidNonWhitelisted nên gửi field lạ sẽ bị lỗi 400.
 */
import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsNumber, Max, Min } from 'class-validator'

export class AdjustTrimDto {
  @ApiProperty({
    example: 50,
    minimum: 0,
    maximum: 500,
    description:
      'Phần méo thợ cắt bỏ ở đầu cây (mm). Chiều dài khả dụng = chiều dài chuẩn - số này (VD 5800 - 50 = 5750). Nhập 0 nếu cây thẳng',
  })
  @Type(() => Number)
  @IsNumber({}, { message: 'trimMm phải là số' })
  @Min(0, { message: 'trimMm không được âm' })
  @Max(500, { message: 'trimMm tối đa 500mm' })
  trimMm: number
}
