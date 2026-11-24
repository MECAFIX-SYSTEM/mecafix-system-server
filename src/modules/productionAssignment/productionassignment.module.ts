import { Module, forwardRef } from '@nestjs/common'

import { DoorAssignmentsModule } from '../door-assignments/door-assignments.module'
import { NotificationsModule } from '../notifications/notifications.module'
import { ProjectsModule } from '../projects/projects.module'
import { ProductionAssignmentController } from './productionassignment.controller'
import { ProductionAssignmentService } from './productionassignment.service'
import { AutoAssignmentConfigModule } from '../system-config/autoassignmentconfig.module'

@Module({
  imports: [
    forwardRef(() => ProjectsModule),
    forwardRef(() => NotificationsModule),
    DoorAssignmentsModule,
    AutoAssignmentConfigModule,
  ],
  controllers: [ProductionAssignmentController],
  providers: [ProductionAssignmentService],
  exports: [ProductionAssignmentService],
})
export class ProductionAssignmentModule {}
