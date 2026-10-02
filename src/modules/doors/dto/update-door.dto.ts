import { ApiProperty, ApiPropertyOptional, PartialType, OmitType } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMinSize,
  IsArray,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  ValidateNested,
} from 'class-validator'
import { CreateDoorDto } from './create-door.dto'

export class DoorComponentMeasurementDto {
  @ApiProperty({ example: 'TOP', description: 'Vị trí khoang theo components của biến thể cửa' })
  @IsString()
  @IsNotEmpty()
  position: string

  @ApiProperty({ example: 1200, description: 'Chiều rộng phủ bì của khoang (mm)' })
  @Type(() => Number)
  @IsNumber()
  @IsPositive()
  rawWidth: number

  @ApiProperty({ example: 800, description: 'Chiều cao phủ bì của khoang (mm)' })
  @Type(() => Number)
  @IsNumber()
  @IsPositive()
  rawHeight: number
}

export class UpdateDoorDto extends PartialType(OmitType(CreateDoorDto, ['projectId'] as const)) {
  @ApiPropertyOptional({
    type: [DoorComponentMeasurementDto],
    description:
      'Bắt buộc với cửa chia đố: nhập riêng chiều rộng và chiều cao phủ bì của từng khoang, đúng position trong measurementGuidance.components.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => DoorComponentMeasurementDto)
  @IsOptional()
  componentMeasurements?: DoorComponentMeasurementDto[]
}
