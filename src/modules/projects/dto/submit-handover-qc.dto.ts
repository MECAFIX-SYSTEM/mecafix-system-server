import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { ArrayNotEmpty, IsArray, IsBoolean, IsOptional, IsString, ValidateNested } from 'class-validator'

export class HandoverQcCheckItemsDto {
  @ApiProperty({
    description: 'Đã lột sạch băng keo / màng nilon bảo vệ trên toàn bộ khung nhôm và kính',
    example: true,
  })
  @IsBoolean()
  protectiveFilmRemoved: boolean

  @ApiProperty({
    description: 'Đã lau sạch kính 2 mặt, cạo sạch keo bọt/silicone thừa và hút bụi rãnh trượt',
    example: true,
  })
  @IsBoolean()
  cleanedAndPolished: boolean

  @ApiProperty({
    description: 'Đầy đủ phụ kiện bàn giao: chìa khóa cơ, nắp chụp lỗ vít, hít/chặn cửa',
    example: true,
  })
  @IsBoolean()
  accessoriesAndKeysComplete: boolean
}

export class SubmitHandoverQcDto {
  @ApiProperty({
    description: 'Kết quả kiểm tra vệ sinh & phụ kiện bàn giao (true = ĐẠT, false = CHƯA ĐẠT)',
    example: true,
  })
  @IsBoolean()
  isPassed: boolean

  @ApiProperty({
    description: 'Chi tiết 3 tiêu chí vệ sinh & bàn giao phụ kiện',
    type: HandoverQcCheckItemsDto,
  })
  @ValidateNested()
  @Type(() => HandoverQcCheckItemsDto)
  checkItems: HandoverQcCheckItemsDto

  @ApiProperty({
    description:
      'Danh sách object keys ảnh minh chứng lưu trên Backblaze B2 (category: final-handover). Tối thiểu 1 ảnh.',
    type: [String],
    example: ['projects/e5db1081-c751-4d53-9aeb-fc4709f06f32/qc/final-handover/door1-clean.jpg'],
  })
  @IsArray()
  @ArrayNotEmpty({ message: 'Bắt buộc phải có ít nhất 1 ảnh minh chứng hoàn thiện vệ sinh bàn giao.' })
  @IsString({ each: true })
  evidenceKeys: string[]

  @ApiPropertyOptional({
    description: 'Bắt buộc khi isPassed = false: Lý do lỗi cần thợ vệ sinh / bổ sung phụ kiện lại',
    example: 'Kính còn dính vệt keo silicone góc trên bên phải, chưa gắn nắp chụp vít chân khung.',
  })
  @IsOptional()
  @IsString()
  failReason?: string

  @ApiPropertyOptional({
    description: 'Ghi chú thêm của QC (nếu có)',
    example: 'Đã vệ sinh sạch sẽ 2 mặt kính, bàn giao đủ 03 chìa khóa cửa chính.',
  })
  @IsOptional()
  @IsString()
  note?: string
}
