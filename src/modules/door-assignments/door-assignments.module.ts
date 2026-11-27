import { Module, forwardRef } from '@nestjs/common'
import { NotificationsModule } from '../notifications/notifications.module'
import { QcModule } from '../qc/qc.module'
import { DoorAssignmentsController } from './door-assignments.controller'
import { DoorAssignmentsService } from './door-assignments.service'

@Module({
  imports: [forwardRef(() => NotificationsModule), forwardRef(() => QcModule)],
  controllers: [DoorAssignmentsController],
  providers: [DoorAssignmentsService],
  exports: [DoorAssignmentsService],
})
export class DoorAssignmentsModule {}
