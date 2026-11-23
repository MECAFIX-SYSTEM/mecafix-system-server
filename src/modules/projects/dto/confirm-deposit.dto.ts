import { ApiPropertyOptional } from '@nestjs/swagger'
import { Transform, Type } from 'class-transformer'
import { IsArray, IsNumber, IsOptional, IsString, Min } from 'class-validator'

function parseEvidenceKeys(value: unknown): unknown {
  if (typeof value !== 'string') return value
  try {
    const parsed: unknown = JSON.parse(value) as unknown
    return Array.isArray(parsed) ? (parsed as unknown[]) : [value]
  } catch {
    return [value]
  }
}

export class ConfirmDepositDto {
  @ApiPropertyOptional({
    example: 25000000,
    description:
      'Số tiền cọc chủ xưởng xác nhận cuối cùng (VNĐ). Nếu bỏ trống, backend dùng số tiền QC đã upload trước đó.',
  })
  @Type(() => Number)
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Số tiền cọc phải là số hợp lệ, tối đa 2 chữ số thập phân' })
  @Min(0.01, { message: 'Số tiền cọc phải lớn hơn 0' })
  depositPaid?: number

  @ApiPropertyOptional({
    type: [String],
    example: ['projects/project-uuid/qc/customer-confirmation/evidence.jpg'],
    description:
      'Key ảnh QC/chủ xưởng đã upload trước đó; với multipart/form-data gửi giá trị JSON array. Ảnh chủ xưởng vừa chọn gửi qua files sẽ tự được thêm.',
  })
  @Transform(({ value }: { value: unknown }) => parseEvidenceKeys(value))
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  evidenceKeys?: string[]
}
