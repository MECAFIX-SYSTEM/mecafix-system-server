import { ApiPropertyOptional } from '@nestjs/swagger'
import { IsEnum, IsOptional, IsString } from 'class-validator'
import { AluminumSystem, DoorType, ProfileRole, SupportedSwing } from '@prisma/client'

export class FilterAluminumProfileDto {
  @ApiPropertyOptional({ enum: AluminumSystem })
  @IsEnum(AluminumSystem)
  @IsOptional()
  system?: AluminumSystem

  @ApiPropertyOptional({ enum: DoorType })
  @IsEnum(DoorType)
  @IsOptional()
  doorType?: DoorType

  @ApiPropertyOptional({ enum: ProfileRole })
  @IsEnum(ProfileRole)
  @IsOptional()
  role?: ProfileRole

  @ApiPropertyOptional({ enum: SupportedSwing })
  @IsEnum(SupportedSwing)
  @IsOptional()
  supportedSwing?: SupportedSwing

  @ApiPropertyOptional({ example: 'C33', description: 'Tìm theo mã hoặc tên cây nhôm' })
  @IsString()
  @IsOptional()
  keyword?: string
}
