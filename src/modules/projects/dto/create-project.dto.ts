import { ApiProperty } from '@nestjs/swagger'
import { IsNotEmpty, IsString, Matches } from 'class-validator'

export class CreateProjectDto {
  @ApiProperty({
    example: 'PRJ-2026-001',
    description: 'Mã hồ sơ công trình duy nhất trong hệ thống',
  })
  @IsString({ message: 'Mã công trình phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Mã công trình không được để trống' })
  code: string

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
}
