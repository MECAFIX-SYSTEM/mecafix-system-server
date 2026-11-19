/**
 * adjust-trim.dto.ts - DỮ LIỆU THỢ CẮT GỬI LÊN KHI KIỂM TRA TỪNG CÂY NHÔM
 *
 * Khi dự án còn QUOTED, thợ cắt kiểm tra từng cây nhôm của mỗi loại trong kho. Cây nào méo đầu thì gọt bỏ
 * rồi nhập số mm đã bỏ CHO ĐÚNG CÂY ĐÓ (barIndex = cây số mấy của loại, bắt đầu từ 1; ruleId nằm trên URL).
 * Cây tốt vẫn phải gửi với trimMm = 0 để được ghi là đã kiểm tra.
 *
 * Tương thích cũ: chỉ gửi trimMm (không gửi bars) thì áp dụng cho MỌI cây hiện có của loại này.
 *
 * main.ts đã bật ValidationPipe với whitelist + forbidNonWhitelisted nên gửi field lạ sẽ bị lỗi 400.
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
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator'

export class BarTrimDto {
  @ApiProperty({
    example: 2,
    minimum: 1,
    maximum: 100,
    description:
      'Cây số mấy của loại này (bắt đầu từ 1), lấy từ GET /cut-list/inspection -> profiles[].bars[].barIndex',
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

export class AdjustTrimDto {
  @ApiPropertyOptional({
    type: [BarTrimDto],
    description:
      'Kiểm tra TỪNG CÂY: mỗi phần tử là 1 cây (barIndex + trimMm). Gửi nhiều cây trong 1 lần được. Không gửi cùng trimMm.',
  })
  @IsOptional()
  @IsArray({ message: 'bars phải là mảng' })
  @ArrayMinSize(1, { message: 'bars phải có ít nhất 1 cây' })
  @ArrayMaxSize(100, { message: 'bars tối đa 100 cây mỗi lần' })
  @ValidateNested({ each: true })
  @Type(() => BarTrimDto)
  bars?: BarTrimDto[]

  @ApiPropertyOptional({
    example: 50,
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

  @ApiPropertyOptional({
    example: 'Đầu cây bị móp khi vận chuyển',
    maxLength: 500,
    description: 'Chỉ dùng cùng trimMm (kiểu cũ). Kiểu mới ghi chú nằm trong từng phần tử bars[].',
  })
  @IsOptional()
  @IsString({ message: 'note phải là chuỗi' })
  @MaxLength(500, { message: 'note tối đa 500 ký tự' })
  note?: string
}
