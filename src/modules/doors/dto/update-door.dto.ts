import { PartialType, OmitType } from '@nestjs/swagger'
import { CreateDoorDto } from './create-door.dto'

export class UpdateDoorDto extends PartialType(OmitType(CreateDoorDto, ['projectId'] as const)) {}
