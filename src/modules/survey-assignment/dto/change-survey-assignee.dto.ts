import { ApiPropertyOptional } from '@nestjs/swagger'
import { IsOptional, IsUUID } from 'class-validator'

export class ChangeSurveyAssigneeDto {
  @ApiPropertyOptional({
    example: 'e5db1081-c751-4d53-9aeb-fc4709f06f32',
    description:
      'Thợ đo mới (phải nằm trong availableSurveyors của GET /survey-assignment/preview). Bỏ trống = giữ nguyên.',
  })
  @IsOptional()
  @IsUUID('all', { message: 'surveyorId phải là UUID hợp lệ' })
  surveyorId?: string

  @ApiPropertyOptional({
    example: 'e5db1081-c751-4d53-9aeb-fc4709f06f32',
    nullable: true,
    description: 'QC đi cùng (phải nằm trong availableQcs). Bỏ trống = giữ nguyên; gửi null = bỏ QC đi cùng.',
  })
  @IsOptional()
  @IsUUID('all', { message: 'surveyQcId phải là UUID hợp lệ' })
  surveyQcId?: string | null
}
