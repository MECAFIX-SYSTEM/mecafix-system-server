import { ApiProperty } from '@nestjs/swagger'
import { QcStage } from '@prisma/client'
import { IsEnum } from 'class-validator'

export class StartQcStageDto {
  @ApiProperty({
    enum: QcStage,
    description: 'Công đoạn QC cần bắt đầu kiểm tra cho công trình này',
    example: QcStage.SURVEY_INSPECTION,
  })
  @IsEnum(QcStage)
  stage: QcStage
}
