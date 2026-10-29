import { Module, forwardRef } from '@nestjs/common'
import { DoorsService } from './doors.service'
import { DoorsController } from './doors.controller'
import { PrismaModule } from 'src/database/prisma.module'
import { NotificationsModule } from '../notifications/notifications.module'

@Module({
  imports: [PrismaModule, forwardRef(() => NotificationsModule)],
  controllers: [DoorsController],
  providers: [DoorsService],
  exports: [DoorsService],
})
export class DoorsModule {}
