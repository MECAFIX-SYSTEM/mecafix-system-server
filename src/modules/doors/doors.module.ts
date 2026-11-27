import { Module, forwardRef } from '@nestjs/common'
import { DoorsService } from './doors.service'
import { DoorsController } from './doors.controller'
import { PrismaModule } from 'src/database/prisma.module'
import { NotificationsModule } from '../notifications/notifications.module'
import { QcModule } from '../qc/qc.module'

@Module({
  imports: [PrismaModule, forwardRef(() => NotificationsModule), forwardRef(() => QcModule)],
  controllers: [DoorsController],
  providers: [DoorsService],
  exports: [DoorsService],
})
export class DoorsModule {}
