import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { AluminumSystem } from '@prisma/client'
import { IsDateString, IsEnum, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, ValidateBy } from 'class-validator'

const IsFutureDate = () =>
  ValidateBy({
    name: 'isFutureDate',
    validator: {
      validate(value: unknown): boolean {
        if (typeof value !== 'string') return false
        const timestamp = Date.parse(value)
        return Number.isFinite(timestamp) && timestamp > Date.now()
      },
      defaultMessage: () => 'Thời gian bàn giao dự kiến phải nằm trong tương lai.',
    },
  })

export class CreateProjectDto {
  @ApiPropertyOptional({
    example: 'PRJ-2026-001',
    description: 'Mã công trình tùy chọn; nếu bỏ trống, hệ thống tự tạo mã duy nhất.',
  })
  @IsOptional()
  @IsString({ message: 'Mã công trình phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Mã công trình không được để trống' })
  code?: string

  @ApiProperty({
    example: 'Biệt Thự Vườn Thảo Điền',
    description: 'Tên nhận diện dự án/công trình',
  })
  @IsString({ message: 'Tên công trình phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Tên công trình không được để trống' })
  name: string

  @ApiProperty({
    example: 'Nguyễn Văn Khách Hàng',
    description: 'Họ và tên chủ nhà/chủ đầu tư',
  })
  @IsString({ message: 'Tên khách hàng phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Tên khách hàng không được để trống' })
  clientName: string

  @ApiProperty({
    example: '0987654321',
    description: 'Số điện thoại liên hệ của chủ nhà',
  })
  @IsString()
  @IsNotEmpty({ message: 'Số điện thoại không được để trống' })
  @Matches(/^[0-9]{10}$/, { message: 'Số điện thoại phải bao gồm đúng 10 chữ số' })
  clientPhone: string

  @ApiProperty({
    example: '12 Đường Số 8, Phường Thảo Điền, TP. Thủ Đức',
    description: 'Địa chỉ công trình nơi thợ sẽ đến khảo sát và lắp đặt',
  })
  @IsString({ message: 'Địa chỉ phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Địa chỉ công trình không được để trống' })
  clientAddress: string

  @ApiPropertyOptional({
    enum: AluminumSystem,
    description:
      'Hệ nhôm gợi ý cho công trình. Hệ nhôm thực tế và công thức phải được chọn riêng ở từng bộ cửa khi khảo sát.',
  })
  @IsOptional()
  @IsEnum(AluminumSystem)
  system?: AluminumSystem

  @ApiPropertyOptional({
    example: 'Đen nhám',
    description: 'Màu nhôm mặc định của công trình; có thể đổi theo từng cửa.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  aluminumColor?: string

  @ApiPropertyOptional({
    example: '2026-12-15T17:00:00+07:00',
    description: 'Ngày giờ bàn giao dự kiến phải ở tương lai, ISO 8601 kèm múi giờ.',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  @IsFutureDate()
  expectedDeliveryAt?: string
}
