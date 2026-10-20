/*
https://docs.nestjs.com/modules
*/

import { Module } from '@nestjs/common'
import { GlassController } from './glassmodule.controller'
import { GlassService } from './glassorder.service'

@Module({
  controllers: [GlassController],
  providers: [GlassService],
  exports: [GlassService],
})
export class GlassOrderModule {}
