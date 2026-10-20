import { AluminumProfilesService } from './aluminum-profiles.service'
import { AluminumProfilesController } from './aluminum-profiles.controller'
/*
https://docs.nestjs.com/modules
*/

import { Module } from '@nestjs/common'

@Module({
  controllers: [AluminumProfilesController],
  providers: [AluminumProfilesService],
  exports: [AluminumProfilesService],
})
export class AluminumProfilesModule {}
