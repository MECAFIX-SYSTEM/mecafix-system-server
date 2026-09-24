import { ApiProperty } from '@nestjs/swagger'
import { IsNotEmpty, IsUUID } from 'class-validator'

export class AssignSurveyorDto {
  @ApiProperty({
    example: 'd3b07384-d113-4607-b286-6593a2eb9cf5',
    description: 'ID tài khoản Thợ đo (Surveyor) được chỉ định',
  })
  @IsUUID('4', { message: 'ID thợ đo phải đúng định dạng UUID' })
  @IsNotEmpty({ message: 'ID thợ đo không được để trống' })
  surveyorId: string
}
