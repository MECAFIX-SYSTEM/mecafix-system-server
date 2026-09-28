import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsBoolean, IsEnum, IsNotEmpty, IsOptional, IsString, MinLength } from 'class-validator'
import { UserRole } from '@prisma/client'

export class ChangePasswordDto {
  @ApiProperty({ example: '123456', description: 'Mật khẩu hiện tại của nhân sự' })
  @IsString()
  @IsNotEmpty({ message: 'Mật khẩu cũ không được để trống' })
  oldPassword: string

  @ApiProperty({ example: '654321', description: 'Mật khẩu mới (tối thiểu 6 ký tự)' })
  @IsString()
  @MinLength(6, { message: 'Mật khẩu mới tối thiểu phải từ 6 ký tự' })
  newPassword: string
}

export class ResetPasswordByOwnerDto {
  @ApiProperty({ example: '123456', description: 'Mật khẩu mới do Chủ xưởng cấp lại' })
  @IsString()
  @MinLength(6, { message: 'Mật khẩu mới tối thiểu 6 ký tự' })
  newPassword: string
}

export class UpdateUserStatusDto {
  @ApiProperty({ example: false, description: 'Trạng thái hoạt động (false: Khóa, true: Mở)' })
  @IsBoolean()
  isActive: boolean
}

export class QueryUsersDto {
  @ApiPropertyOptional({
    enum: UserRole,
    example: UserRole.WORKSHOP_FABRICATOR,
    description: 'Lọc danh sách nhân sự theo vai trò',
  })
  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole

  @ApiPropertyOptional({
    example: true,
    description: 'Lọc theo trạng thái hoạt động (true/false)',
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean
}
