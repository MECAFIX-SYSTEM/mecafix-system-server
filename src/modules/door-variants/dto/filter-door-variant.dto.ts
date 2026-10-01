import { ApiPropertyOptional } from '@nestjs/swagger'
import { IsEnum, IsOptional, IsBoolean } from 'class-validator'
import { Transform } from 'class-transformer'
import { DoorType } from '@prisma/client'

export class FilterDoorVariantDto {
  @ApiPropertyOptional({
    enum: DoorType,
    description: 'Lọc theo loại cửa: FIXED_WINDOW, CASEMENT_WINDOW, CASEMENT_DOOR',
  })
  @IsEnum(DoorType)
  @IsOptional()
  doorType?: DoorType

  @ApiPropertyOptional({
    description: 'Lọc theo trạng thái kích hoạt (true/false)',
  })
  @IsBoolean()
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  isActive?: boolean
}
