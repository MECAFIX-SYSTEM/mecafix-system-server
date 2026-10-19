import { ApiProperty } from '@nestjs/swagger'
import { ArrayMinSize, ArrayUnique, IsArray, IsUUID } from 'class-validator'

export class AssignInstallersDto {
  @ApiProperty({
    type: [String],
    example: ['e5db1081-c751-4d53-9aeb-fc4709f06f32', '18bb88d4-bbdf-4715-a6f6-0c3f2d56a36a'],
    description:
      'Danh sách đầy đủ ID các tài khoản đang hoạt động với role ON_SITE_INSTALLER. Gọi lại API sẽ thay thế danh sách đã phân công.',
  })
  @IsArray({ message: 'installerIds phải là một danh sách' })
  @ArrayMinSize(1, { message: 'Phải phân công ít nhất một thợ lắp' })
  @ArrayUnique({ message: 'installerIds không được chứa ID trùng lặp' })
  @IsUUID('4', { each: true, message: 'Mỗi installerId phải là UUID hợp lệ' })
  installerIds: string[]
}
