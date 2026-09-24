import { ApiProperty } from '@nestjs/swagger'
import { IsEnum, IsNotEmpty, IsString, Matches, MinLength } from 'class-validator'
import { UserRole } from '@prisma/client'

export class CreateUserDto {
  @ApiProperty({
    example: '0908889999',
    description: 'Số điện thoại nhân sự mới',
  })
  @IsString()
  @IsNotEmpty({ message: 'Số điện thoại không được để trống' })
  @Matches(/^[0-9]{10}$/, { message: 'Số điện thoại phải bao gồm đúng 10 chữ số' })
  phone: string

  @ApiProperty({
    example: 'Nguyễn Văn Thợ Xưởng',
    description: 'Họ và tên đầy đủ của nhân sự',
  })
  @IsString()
  @IsNotEmpty({ message: 'Họ và tên không được để trống' })
  fullName: string

  @ApiProperty({
    example: '123456',
    description: 'Mật khẩu khởi tạo ban đầu',
  })
  @IsString()
  @MinLength(6, { message: 'Mật khẩu tối thiểu phải từ 6 ký tự' })
  password: string

  @ApiProperty({
    enum: UserRole,
    example: UserRole.WORKSHOP_FABRICATOR,
    description: 'Chức danh vai trò (Role) trong xưởng',
  })
  @IsEnum(UserRole, { message: 'Role không hợp lệ' })
  role: UserRole
}
