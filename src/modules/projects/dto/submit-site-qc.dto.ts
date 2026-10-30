import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  ValidateIf,
  ValidateNested,
} from 'class-validator'

export class SiteCheckItemsDto {
  @ApiProperty({
    example: true,
    description:
      'Khung bao & Cố định: Khung phải vuông góc, thẳng đứng (dùng thước nivo), bám chắc vào tường, không bị xê dịch; khe hở xung quanh được bơm keo bọt nở và bắn silicone chống thấm kỹ càng.',
  })
  @IsBoolean()
  frameAndFixing: boolean

  @ApiProperty({
    example: true,
    description:
      'Thẩm mỹ & Mối nối: Nhôm chính hãng màu đều, không trầy xước; góc cắt 45 độ phải kín khít, không bị hở hay lệch mí.',
  })
  @IsBoolean()
  aestheticsAndJoints: boolean

  @ApiProperty({
    example: true,
    description:
      'Vận hành: Đóng mở nhẹ nhàng, êm ái; cánh cửa áp khít vào gioăng cao su, không bị xệ cánh, không bị hở sáng, khóa chốt khớp chặt.',
  })
  @IsBoolean()
  operation: boolean

  @ApiProperty({
    example: true,
    description:
      'Chống nước: Kiểm tra các lỗ thoát nước ở khung không bị tắc và xịt nước thử để đảm bảo không bị ngấm nước mưa vào nhà.',
  })
  @IsBoolean()
  waterproofing: boolean

  @ApiPropertyOptional({
    example: 'Khung bắn 8 tắc kê sắt, đường keo silicone A500 sắc nét',
    description: 'Ghi chú kỹ thuật bổ sung của kiểm định viên nếu có',
  })
  @IsOptional()
  @IsString()
  notes?: string
}

export class SubmitSiteQcDto {
  @ApiProperty({ example: true, description: 'Kết quả kiểm tra lắp đặt: true = ĐẠT, false = CHƯA ĐẠT / LỖI' })
  @IsBoolean()
  isPassed: boolean

  @ApiProperty({
    description: 'Đánh giá chi tiết 4 tiêu chí nghiệm thu lắp đặt tại hiện trường',
    type: SiteCheckItemsDto,
  })
  @IsObject()
  @ValidateNested()
  @Type(() => SiteCheckItemsDto)
  checkItems: SiteCheckItemsDto

  @ApiPropertyOptional({
    example: 'Góc cắt phía trên cánh bị hở mí 1.5mm và khe hở góc dưới chưa bắn đủ keo silicone chống thấm',
    description: 'Lý do chưa đạt; bắt buộc nếu isPassed = false',
  })
  @ValidateIf((dto: SubmitSiteQcDto) => !dto.isPassed)
  @IsString()
  @IsNotEmpty({ message: 'Bắt buộc nhập lý do lỗi khi nghiệm thu lắp đặt không đạt' })
  failReason?: string

  @ApiProperty({
    type: [String],
    example: [
      'projects/project-uuid/qc/on-site-installation/frame-nivo.jpg',
      'projects/project-uuid/qc/on-site-installation/corner-seam.jpg',
      'projects/project-uuid/qc/on-site-installation/operation-lock.jpg',
      'projects/project-uuid/qc/on-site-installation/water-test.jpg',
    ],
    description:
      'Danh sách object key ảnh minh chứng do POST /projects/{id}/qc/evidence?category=on-site-installation trả về. Bắt buộc có ít nhất 1 ảnh (đạt: lưu bằng chứng chất lượng; không đạt: lưu vị trí lỗi).',
  })
  @IsArray()
  @ArrayMinSize(1, { message: 'Bắt buộc có ít nhất 1 ảnh minh chứng cho biên bản nghiệm thu hiện trường' })
  @IsNotEmpty({ each: true })
  @IsString({ each: true })
  evidenceKeys: string[]
}
