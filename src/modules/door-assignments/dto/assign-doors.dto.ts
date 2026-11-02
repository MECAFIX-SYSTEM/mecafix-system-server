import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { ArrayMaxSize, ArrayMinSize, IsArray, IsUUID, ValidateNested } from 'class-validator'
import { AssignmentDurationDto } from '../../projects/dto/assignment-duration.dto'

export class DoorAssignmentItemDto extends AssignmentDurationDto {
  @ApiProperty({ example: 'd6ff18a2-50d5-4176-82d2-64122744ca6f', description: 'ID bộ cửa' })
  @IsUUID('all')
  doorId: string

  @ApiProperty({ example: 'e5db1081-c751-4d53-9aeb-fc4709f06f32', description: 'ID thợ (ON_SITE_INSTALLER)' })
  @IsUUID('4')
  installerId: string
}

export class AssignDoorsDto {
  @ApiProperty({ type: [DoorAssignmentItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => DoorAssignmentItemDto)
  assignments: DoorAssignmentItemDto[]
}
