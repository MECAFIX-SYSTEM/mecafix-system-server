import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsArray, IsBoolean, IsNotEmpty, IsObject, IsOptional, IsString, IsUUID, ValidateNested } from 'class-validator'
import { Type } from 'class-transformer'

export class DoorQcEvidenceDto {
  @ApiProperty({
    example: 'https://s3.ap-southeast-1.amazonaws.com/mecafix/overall.jpg',
    description: 'Ảnh chụp toàn cảnh bộ cửa sau khi lắp hoàn thiện và đóng kín',
  })
  @IsString({ message: 'Đường dẫn ảnh toàn cảnh phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Bắt buộc phải có ảnh chụp toàn cảnh cửa' })
  overallImage: string

  @ApiProperty({
    example: 'https://s3.ap-southeast-1.amazonaws.com/mecafix/wall-joint.jpg',
    description: 'Ảnh cận cảnh đường keo silicone/foam tiếp giáp giữa khung bao và tường',
  })
  @IsString({ message: 'Đường dẫn ảnh đường keo phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Bắt buộc phải có ảnh đường keo tiếp giáp tường' })
  wallJointImage: string

  @ApiProperty({
    example: 'https://s3.ap-southeast-1.amazonaws.com/mecafix/corner-joint.jpg',
    description: 'Ảnh cận cảnh góc ghép ép mòi hoặc bắt ke liên kết khung/cánh',
  })
  @IsString({ message: 'Đường dẫn ảnh góc ghép phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Bắt buộc phải có ảnh góc ghép khung nhôm' })
  cornerJointImage: string

  @ApiProperty({
    example: 'https://s3.ap-southeast-1.amazonaws.com/mecafix/level-nivo.jpg',
    description: 'Ảnh áp thước Nivo bọt nước hoặc tia laser đo độ thẳng đứng/cân bằng',
  })
  @IsString({ message: 'Đường dẫn ảnh nivo phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Bắt buộc phải có ảnh kiểm tra cân bằng Nivo' })
  levelNivoImage: string

  @ApiPropertyOptional({
    example: 'https://s3.ap-southeast-1.amazonaws.com/mecafix/hardware.jpg',
    description: 'Ảnh cận cảnh miệng khóa, tay nắm, bản lề hoặc thanh chống gió chữ A',
  })
  @IsOptional()
  @IsString({ message: 'Đường dẫn ảnh phụ kiện phải là chuỗi ký tự' })
  hardwareAndLockImage?: string

  @ApiPropertyOptional({
    example: 'https://s3.ap-southeast-1.amazonaws.com/mecafix/bottom-gap.jpg',
    description: 'Ảnh khe hở đáy cánh với sàn nhà hoặc khe hở đố giữa 2 cánh',
  })
  @IsOptional()
  @IsString({ message: 'Đường dẫn ảnh khe hở phải là chuỗi ký tự' })
  bottomGapImage?: string

  @ApiPropertyOptional({
    example: 'https://s3.ap-southeast-1.amazonaws.com/mecafix/glass-gasket.jpg',
    description: 'Ảnh sập nẹp nhôm và gioăng cao su chèn kính (hoặc chỉ keo kính Fix)',
  })
  @IsOptional()
  @IsString({ message: 'Đường dẫn ảnh gioăng/nẹp kính phải là chuỗi ký tự' })
  glassGasketImage?: string

  @ApiPropertyOptional({
    example: ['https://s3.ap-southeast-1.amazonaws.com/mecafix/defect-scratch.jpg'],
    description: 'Danh sách ảnh chụp cận cảnh các vị trí trầy xước/lỗi nếu đánh rớt',
    type: [String],
  })
  @IsOptional()
  @IsArray({ message: 'Ảnh khuyết tật phải là một danh sách chuỗi' })
  @IsString({ each: true, message: 'Đường dẫn ảnh khuyết tật phải là chuỗi ký tự' })
  defectImages?: string[]
}

export class SubmitSiteQcDto {
  @ApiProperty({
    example: 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d',
    description: 'ID bộ cửa được nghiệm thu (Bắt buộc chọn đúng cửa)',
  })
  @IsNotEmpty({ message: 'Bắt buộc phải chọn cửa cần nghiệm thu' })
  @IsUUID('4', { message: 'ID cửa phải là định dạng UUID' })
  doorId: string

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
    description: 'Object chứa chi tiết từng góc chụp kỹ thuật theo tiêu chuẩn',
    type: DoorQcEvidenceDto,
  })
  @ValidateNested()
  @Type(() => DoorQcEvidenceDto)
  @IsNotEmpty({ message: 'Cần cung cấp đầy đủ các góc chụp nghiệm thu' })
  evidenceImages: DoorQcEvidenceDto

  @ApiPropertyOptional({
    example: 'Đường keo cạnh dưới bị rỗ bọt khí, cánh cửa cọ xát nhẹ vào khung khi đóng',
    description: 'Bắt buộc nhập lý do nếu đánh rớt (isPassed = false)',
  })
  @IsOptional()
  @IsString({ message: 'Lý do không đạt phải là chuỗi ký tự' })
  failReason?: string
}
