import { Module, forwardRef } from '@nestjs/common'
import { NotificationsModule } from '../notifications/notifications.module'
import { DoorAssignmentsController } from './door-assignments.controller'
import { DoorAssignmentsService } from './door-assignments.service'

@Module({
  imports: [forwardRef(() => NotificationsModule)],
  controllers: [DoorAssignmentsController],
  providers: [DoorAssignmentsService],
  exports: [DoorAssignmentsService],
})
export class DoorAssignmentsModule {}
