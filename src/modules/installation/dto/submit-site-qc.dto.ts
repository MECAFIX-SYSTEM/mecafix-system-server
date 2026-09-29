import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsArray, IsBoolean, IsNotEmpty, IsObject, IsOptional, IsString, IsUUID } from 'class-validator'

export class SubmitSiteQcDto {
  @ApiPropertyOptional({
    example: 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d',
    description: 'ID bộ cửa được nghiệm thu (bỏ trống nếu nghiệm thu toàn bộ công trình)',
  })
  @IsOptional()
  @IsUUID('4', { message: 'ID cửa phải là định dạng UUID' })
  doorId?: string

  @ApiProperty({
    example: true,
    description: 'Kết quả đánh giá: true = ĐẠT KỸ THUẬT, false = KHÔNG ĐẠT (BLOCK TIẾN ĐỘ)',
  })
  @IsBoolean({ message: 'Kết quả nghiệm thu phải là true hoặc false' })
  @IsNotEmpty({ message: 'Kết quả nghiệm thu không được để trống' })
  isPassed: boolean

  @ApiProperty({
    example: {
      nivoLevelOk: true,
      siliconeSeamOk: true,
      smoothOperationOk: true,
      hardwareFastenedOk: true,
      noScratchOk: true,
    },
    description: 'Checklist tiêu chuẩn kỹ thuật lắp đặt hiện trường',
  })
  @IsObject({ message: 'Checklist nghiệm thu phải là object' })
  @IsNotEmpty({ message: 'Checklist nghiệm thu không được để trống' })
  checkItems: Record<string, boolean>

  @ApiProperty({
    example: ['https://s3.ap-southeast-1.amazonaws.com/mecafix/qc-site-door-level.jpg'],
    description: 'Ảnh chụp minh chứng nivo, đường keo silicone, bản lề',
    type: [String],
  })
  @IsArray({ message: 'Ảnh nghiệm thu phải là một danh sách chuỗi URL' })
  @IsString({ each: true, message: 'Đường dẫn ảnh phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Phải tải lên ít nhất một ảnh minh chứng nghiệm thu' })
  evidenceImages: string[]

  @ApiPropertyOptional({
    example: 'Đường keo cạnh dưới bị rỗ bọt khí, cánh cửa cọ xát nhẹ vào khung khi đóng',
    description: 'Bắt buộc nhập lý do nếu đánh rớt (isPassed = false)',
  })
  @IsOptional()
  @IsString({ message: 'Lý do không đạt phải là chuỗi ký tự' })
  failReason?: string
}
