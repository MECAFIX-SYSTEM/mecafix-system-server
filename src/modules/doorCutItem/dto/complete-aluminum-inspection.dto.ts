/**
 * complete-aluminum-inspection.dto.ts - THỢ CẮT XÁC NHẬN ĐÃ KIỂM TRA XONG CÂY NHÔM
 *
 * Gọi sau khi thợ cắt đã nhập phần hỏng (nếu có) cho các loại cây bị hỏng.
 * Các loại cây còn lại được ghi nhận là tốt (trimMm = 0). Body có thể là {}.
 */
import { ApiPropertyOptional } from '@nestjs/swagger'
import { IsOptional, IsString, MaxLength } from 'class-validator'

export class CompleteAluminumInspectionDto {
  @ApiPropertyOptional({
    example: 'Đã kiểm tra toàn bộ cây trong kho, chỉ C3303 bị móp đầu',
    maxLength: 500,
    description: 'Ghi chú chung của lần kiểm tra (tùy chọn, tối đa 500 ký tự)',
  })
  @IsOptional()
  @IsString({ message: 'note phải là chuỗi' })
  @MaxLength(500, { message: 'note tối đa 500 ký tự' })
  note?: string
}
