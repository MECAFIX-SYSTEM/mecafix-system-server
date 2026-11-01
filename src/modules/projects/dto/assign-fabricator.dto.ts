import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsInt, IsUUID, Max, Min } from 'class-validator'

export class AssignFabricatorDto {
  @ApiProperty({
    example: 'e5db1081-c751-4d53-9aeb-fc4709f06f32',
    description: 'ID tài khoản đang hoạt động với role WORKSHOP_FABRICATOR',
  })
  @IsUUID('4', { message: 'fabricatorId phải là UUID hợp lệ' })
  fabricatorId: string

  @ApiProperty({
    example: 48,
    description: 'Thời hạn hoàn thành tính bằng giờ, bắt đầu từ lúc phân công thành công (1-720 giờ)',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(720)
  durationHours: number
}
