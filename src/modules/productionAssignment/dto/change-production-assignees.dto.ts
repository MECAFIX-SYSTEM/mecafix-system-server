import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { ArrayMaxSize, ArrayMinSize, IsArray, IsOptional, IsUUID, ValidateNested } from 'class-validator'
// ...
export class ChangeProductionDoorAssigneeDto {
  @ApiProperty({ description: 'ID bộ cửa cần giao / đổi thợ lắp khung' })
  @IsUUID('all')
  doorId: string

  @ApiProperty({ description: 'Thợ lắp khung mới (nằm trong suggestion.doors[].candidates của preview-confirm)' })
  @IsUUID('4')
  installerId: string
}

export class ChangeProductionAssigneesDto {
  @ApiPropertyOptional({
    description:
      'Thợ cắt mới (nằm trong suggestion.cutter.candidates). Chỉ đổi được khi thợ cũ chưa bắt đầu / đang REWORK.',
  })
  @IsOptional()
  @IsUUID('4')
  cutterId?: string

  @ApiPropertyOptional({
    description: 'QC phụ trách sản xuất mới (nằm trong suggestion.qc.candidates).',
  })
  @IsOptional()
  @IsUUID('4')
  qcId?: string

  @ApiPropertyOptional({
    type: [ChangeProductionDoorAssigneeDto],
    description: 'Đổi thợ lắp khung theo từng bộ cửa. Chỉ gửi các bộ cần đổi.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ChangeProductionDoorAssigneeDto)
  doors?: ChangeProductionDoorAssigneeDto[]
}
