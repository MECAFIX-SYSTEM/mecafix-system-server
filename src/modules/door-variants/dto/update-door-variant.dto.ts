import { PartialType } from '@nestjs/swagger'
import { CreateDoorVariantDto } from './create-door-variant.dto'

export class UpdateDoorVariantDto extends PartialType(CreateDoorVariantDto) {}
