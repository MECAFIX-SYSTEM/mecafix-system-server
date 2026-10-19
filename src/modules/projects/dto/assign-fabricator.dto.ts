import { ApiProperty } from '@nestjs/swagger'
import { IsUUID } from 'class-validator'

export class AssignFabricatorDto {
  @ApiProperty({
    example: 'e5db1081-c751-4d53-9aeb-fc4709f06f32',
    description: 'ID tài khoản đang hoạt động với role WORKSHOP_FABRICATOR',
  })
  @IsUUID('4', { message: 'fabricatorId phải là UUID hợp lệ' })
  fabricatorId: string
}
