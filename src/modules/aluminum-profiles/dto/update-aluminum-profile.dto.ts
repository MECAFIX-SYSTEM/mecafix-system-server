import { PartialType } from '@nestjs/swagger'
import { CreateAluminumProfileDto } from './create-aluminum-profile.dto'

export class UpdateAluminumProfileDto extends PartialType(CreateAluminumProfileDto) {}
