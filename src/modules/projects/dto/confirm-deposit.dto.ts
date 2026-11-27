import { ApiPropertyOptional } from '@nestjs/swagger'
import { Transform, Type, plainToInstance } from 'class-transformer'
import { IsArray, IsNumber, IsOptional, IsString, Min, ValidateNested } from 'class-validator'
import { ChangeProductionAssigneesDto } from '../../productionAssignment/dto/change-production-assignees.dto'

function parseEvidenceKeys(value: unknown): unknown {
  if (typeof value !== 'string') return value
  try {
    const parsed: unknown = JSON.parse(value) as unknown
    return Array.isArray(parsed) ? (parsed as unknown[]) : [value]
  } catch {
    return [value]
  }
}

/** multipart gửi `assignees` là chuỗi JSON: parse rồi dựng thành instance để ValidateNested chạy được */
function parseAssignees(value: unknown): unknown {
  let raw: unknown = value
  if (typeof value === 'string') {
    try {
      raw = JSON.parse(value) as unknown
    } catch {
      return value
    }
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return plainToInstance(ChangeProductionAssigneesDto, raw)
  }
  return raw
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

  @ApiPropertyOptional({
    type: ChangeProductionAssigneesDto,
    example: '{"cutterId":"uuid","qcId":"uuid","doors":[{"doorId":"uuid","installerId":"uuid"}]}',
    description:
      'Người chủ xưởng đã sửa tay sau khi xem GET /production-assignment/projects/{id}/preview-confirm (suggestion). ' +
      'Với multipart gửi chuỗi JSON. Hệ thống tự giao trước, rồi đổi sang người này; lỗi phần chọn tay được trả trong `manualPick`, việc chốt vẫn thành công.',
  })
  @Transform(({ value }: { value: unknown }) => parseAssignees(value))
  @IsOptional()
  @ValidateNested()
  assignees?: ChangeProductionAssigneesDto
}
