/**
 * qc-inspect-trim.dto.ts - DỮ LIỆU QC DUYỆT VIỆC THỢ CẮT KIỂM TRA TỪNG CÂY NHÔM
 *
 * Hỗ trợ:
 * - QcInspectTrimDto: QC duyệt đạt / trả lại từng cây (barIndexes) hoặc toàn bộ cây của 1 loại (không truyền barIndexes).
 * - BulkQcInspectTrimDto: QC duyệt ĐẠT hàng loạt theo danh sách loại cây (ruleIds) hoặc theo từng cây cụ thể (items).
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator'

export class QcInspectTrimDto {
  @ApiProperty({ example: true, description: 'true = Đạt, false = Lỗi (trả thợ cắt kiểm tra lại)' })
  @IsBoolean({ message: 'isPassed phải là kiểu boolean (true/false)' })
  isPassed: boolean

  @ApiPropertyOptional({
    type: [Number],
    example: [1, 3],
    description: 'Danh sách số thứ tự cây cần duyệt (bắt đầu từ 1). Không truyền = áp dụng cho MỌI cây của loại này.',
  })
  @IsOptional()
  @IsArray({ message: 'barIndexes phải là mảng số nguyên' })
  @ArrayMinSize(1, { message: 'barIndexes phải có ít nhất 1 cây' })
  @ArrayMaxSize(100, { message: 'barIndexes tối đa 100 cây' })
  @ArrayUnique({ message: 'barIndexes không được chứa số cây trùng nhau' })
  @Type(() => Number)
  @IsInt({ each: true, message: 'Mỗi phần tử trong barIndexes phải là số nguyên' })
  @Min(1, { each: true, message: 'barIndex bắt đầu từ 1' })
  @Max(100, { each: true, message: 'barIndex tối đa 100' })
  barIndexes?: number[]

  @ApiPropertyOptional({
    example: 'Cây số 2 còn cong đầu nhưng thợ nhập trim 0mm',
    maxLength: 500,
    description: 'Lý do không đạt (bắt buộc khi isPassed = false)',
  })
  @ValidateIf((o: QcInspectTrimDto) => o.isPassed === false)
  @IsString({ message: 'failReason phải là chuỗi' })
  @IsNotEmpty({ message: 'Bắt buộc nhập lý do (failReason) khi QC đánh giá không đạt' })
  @MaxLength(500, { message: 'failReason tối đa 500 ký tự' })
  failReason?: string

  @ApiPropertyOptional({
    type: [String],
    example: ['projects/project-uuid/qc/cutting/image-uuid.jpg'],
    description: 'Danh sách key ảnh minh chứng (bắt buộc ít nhất 1 ảnh khi isPassed = false)',
  })
  @ValidateIf((o: QcInspectTrimDto) => o.isPassed === false)
  @IsArray({ message: 'evidenceKeys phải là mảng chuỗi' })
  @ArrayMinSize(1, { message: 'Bắt buộc đính kèm ít nhất 1 ảnh minh chứng (evidenceKeys) khi QC không đạt' })
  @ArrayMaxSize(10, { message: 'Tối đa 10 ảnh minh chứng' })
  @IsString({ each: true, message: 'Mỗi phần tử trong evidenceKeys phải là chuỗi' })
  @IsNotEmpty({ each: true, message: 'Key ảnh minh chứng không được rỗng' })
  evidenceKeys?: string[]
}

export class BulkQcInspectTrimItemDto {
  @ApiProperty({
    example: 'b2c3d4e5-f6a7-8b9c-0d1e-2f3a4b5c6d7e',
    description: 'ID loại cây nhôm (ruleId)',
  })
  @IsUUID('4', { message: 'ruleId phải là UUID hợp lệ' })
  ruleId: string

  @ApiPropertyOptional({
    type: [Number],
    example: [1, 2],
    description: 'Danh sách số thứ tự cây duyệt đạt (bắt đầu từ 1). Không truyền = duyệt mọi cây của loại này.',
  })
  @IsOptional()
  @IsArray({ message: 'barIndexes phải là mảng số nguyên' })
  @ArrayMinSize(1, { message: 'barIndexes phải có ít nhất 1 cây' })
  @ArrayMaxSize(100, { message: 'barIndexes tối đa 100 cây' })
  @ArrayUnique({ message: 'barIndexes không được chứa số cây trùng nhau' })
  @Type(() => Number)
  @IsInt({ each: true, message: 'Mỗi phần tử trong barIndexes phải là số nguyên' })
  @Min(1, { each: true, message: 'barIndex bắt đầu từ 1' })
  @Max(100, { each: true, message: 'barIndex tối đa 100' })
  barIndexes?: number[]
}

export class BulkQcInspectTrimDto {
  @ApiPropertyOptional({
    type: [String],
    example: ['b2c3d4e5-f6a7-8b9c-0d1e-2f3a4b5c6d7e'],
    description: 'Duyệt đạt MỌI cây của các loại cây trong danh sách ruleIds này',
  })
  @IsOptional()
  @IsArray({ message: 'ruleIds phải là mảng UUID' })
  @ArrayMinSize(1, { message: 'ruleIds phải có ít nhất 1 phần tử' })
  @ArrayMaxSize(100, { message: 'ruleIds tối đa 100 loại cây' })
  @ArrayUnique({ message: 'ruleIds không được trùng nhau' })
  @IsUUID('4', { each: true, message: 'Mỗi ruleId phải là UUID hợp lệ' })
  ruleIds?: string[]

  @ApiPropertyOptional({
    type: [BulkQcInspectTrimItemDto],
    example: [{ ruleId: 'b2c3d4e5-f6a7-8b9c-0d1e-2f3a4b5c6d7e', barIndexes: [1, 2] }],
    description: 'Duyệt đạt theo TỪNG CÂY cụ thể của từng loại cây',
  })
  @IsOptional()
  @IsArray({ message: 'items phải là mảng' })
  @ArrayMinSize(1, { message: 'items phải có ít nhất 1 phần tử' })
  @ArrayMaxSize(100, { message: 'items tối đa 100 phần tử' })
  @ValidateNested({ each: true })
  @Type(() => BulkQcInspectTrimItemDto)
  items?: BulkQcInspectTrimItemDto[]
}
