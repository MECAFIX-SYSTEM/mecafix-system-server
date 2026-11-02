import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsUUID, Max, Min, ValidateNested } from 'class-validator'

export class DoorAssignmentItemDto {
  @ApiProperty({ example: 'd6ff18a2-50d5-4176-82d2-64122744ca6f', description: 'ID bộ cửa' })
  @IsUUID('all')
  doorId: string

  @ApiProperty({ example: 'e5db1081-c751-4d53-9aeb-fc4709f06f32', description: 'ID thợ (ON_SITE_INSTALLER)' })
  @IsUUID('4')
  installerId: string

  @ApiProperty({ example: 8, description: 'Thời gian được giao để làm xong bộ cửa này (giờ, 1-720)' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(720)
  durationHours: number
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
