import { ApiPropertyOptional, PartialType } from '@nestjs/swagger'
import { CreateProjectDto } from './create-project.dto'
import { IsOptional, IsString } from 'class-validator'

export class UpdateProjectDto extends PartialType(CreateProjectDto) {
  @ApiPropertyOptional({
    example: 'Hẻm nhỏ xe tải không vào được, thợ chuẩn bị xe ba gác',
    description: 'Ghi chú thêm về hiện trường thi công',
  })
  @IsOptional()
  @IsString()
  note?: string
}
