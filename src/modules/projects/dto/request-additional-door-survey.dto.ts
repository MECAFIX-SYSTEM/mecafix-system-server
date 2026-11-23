import { ApiProperty } from '@nestjs/swagger'
import { IsNotEmpty, IsString } from 'class-validator'
import { AssignmentDurationDto } from './assignment-duration.dto'

export class RequestAdditionalDoorSurveyDto extends AssignmentDurationDto {
  @ApiProperty({
    example: 'uuid-tho-do-khao-sat',
    description: 'ID tài khoản thợ đo được giao khảo sát bổ sung.',
  })
  @IsString()
  @IsNotEmpty()
  surveyorId: string
}
