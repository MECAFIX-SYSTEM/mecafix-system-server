import { Door2dService } from './door2d.service'
import { Door2dController } from './door2d.controller'
/*
https://docs.nestjs.com/modules
*/

import { Module } from '@nestjs/common'

@Module({
  imports: [],
  controllers: [Door2dController],
  providers: [Door2dService],
})
export class Door2DModule {}
