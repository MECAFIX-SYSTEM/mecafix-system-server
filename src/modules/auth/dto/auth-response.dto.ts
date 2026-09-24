import { ApiProperty } from '@nestjs/swagger'
import { UserRole } from '@prisma/client'

export class UserProfileDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d' })
  id: string

  @ApiProperty({ example: '0901234567' })
  phone: string

  @ApiProperty({ example: 'Nguyễn Văn Chủ Xưởng' })
  fullName: string

  @ApiProperty({ enum: UserRole, example: UserRole.SHOP_OWNER })
  role: UserRole

  @ApiProperty({ example: true })
  isActive: boolean
}

export class LoginResponseDto {
  @ApiProperty({
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
    description: 'Bearer JWT token dùng cho các request tiếp theo',
  })
  accessToken: string

  @ApiProperty({ type: UserProfileDto })
  user: UserProfileDto
}
