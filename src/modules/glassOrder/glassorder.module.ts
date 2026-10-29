/*
https://docs.nestjs.com/modules
*/

import { Module, forwardRef } from '@nestjs/common'
import { GlassController } from './glassmodule.controller'
import { GlassService } from './glassorder.service'
import { NotificationsModule } from '../notifications/notifications.module'

@Module({
  imports: [forwardRef(() => NotificationsModule)],
  controllers: [GlassController],
  providers: [GlassService],
  exports: [GlassService],
})
export class GlassOrderModule {}
