import { ApiProperty } from '@nestjs/swagger'
import { IsEnum, IsNotEmpty } from 'class-validator'
import { ProjectStatus } from '@prisma/client'

export class UpdateProjectStatusDto {
  @ApiProperty({
    enum: ProjectStatus,
    example: ProjectStatus.MANUFACTURING,
    description: 'Trạng thái mới của công trình theo tiến độ thi công',
  })
  @IsEnum(ProjectStatus, { message: 'Trạng thái dự án không hợp lệ' })
  @IsNotEmpty({ message: 'Trạng thái không được để trống' })
  status: ProjectStatus
}
