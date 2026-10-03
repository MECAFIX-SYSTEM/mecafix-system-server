import { PrismaModule } from 'src/database/prisma.module'
import { DoorVariantsController } from './door-variants.controller'
import { DoorVariantsService } from './door-variants.service'
/*
https://docs.nestjs.com/modules
*/

import { Module } from '@nestjs/common'

@Module({
  imports: [PrismaModule],
  controllers: [DoorVariantsController],
  providers: [DoorVariantsService],
})
export class DoorVariantsModule {}
