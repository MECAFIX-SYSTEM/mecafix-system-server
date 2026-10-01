import { DoorVariantsController } from './door-variants.controller'
import { DoorVariantsService } from './door-variants.service'
/*
https://docs.nestjs.com/modules
*/

import { Module } from '@nestjs/common'

@Module({
  imports: [],
  controllers: [DoorVariantsController],
  providers: [DoorVariantsService],
})
export class DoorVariantsModule {}
