/**
 * bulk-adjust-trim.dto.ts - THỢ CẮT KIỂM TRA NHIỀU LOẠI CÂY NHÔM TRONG 1 LẦN GỌI
 *
 * Mỗi phần tử giống body của PATCH /cut-list/:ruleId/trim nhưng có thêm ruleId.
 * Cây tốt gửi trimMm = 0 để được ghi nhận là đã kiểm tra.
 * main.ts bật whitelist + forbidNonWhitelisted nên gửi field lạ sẽ bị lỗi 400.
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator'

export class BulkAdjustTrimItemDto {
  @ApiProperty({ example: 'b2c3d4e5-f6a7-8b9c-0d1e-2f3a4b5c6d7e', description: 'ID loại cây (ruleId)' })
  @IsUUID('all', { message: 'ruleId phải là UUID hợp lệ' })
  ruleId: string

  @ApiProperty({
    example: 0,
    minimum: 0,
    maximum: 500,
    description: 'Phần hỏng/méo đã gọt bỏ ở đầu cây (mm). Cây tốt nhập 0',
  })
  @Type(() => Number)
  @IsNumber({}, { message: 'trimMm phải là số' })
  @Min(0, { message: 'trimMm không được âm' })
  @Max(500, { message: 'trimMm tối đa 500mm' })
  trimMm: number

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
