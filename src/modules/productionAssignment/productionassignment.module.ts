import { Module, forwardRef } from '@nestjs/common'

import { DoorAssignmentsModule } from '../door-assignments/door-assignments.module'
import { NotificationsModule } from '../notifications/notifications.module'
import { ProjectsModule } from '../projects/projects.module'
import { AutoAssignmentConfigModule } from '../system-config/autoassignmentconfig.module'
import { InstallationAssignmentController } from './installationassignment.controller'
import { InstallationAssignmentService } from './installationassignment.service'
import { InstallScheduleReminderMonitor } from './installation-schedule-reminder.monitor'
import { ProductionAssignmentController } from './productionassignment.controller'
import { ProductionAssignmentService } from './productionassignment.service'
import { WorkforceScheduleController } from './workforce-schedule.controller'
import { WorkforceScheduleService } from './workforce-schedule.service'

@Module({
  imports: [
    forwardRef(() => ProjectsModule),
    forwardRef(() => NotificationsModule),
    DoorAssignmentsModule,
    AutoAssignmentConfigModule,
  ],
  controllers: [ProductionAssignmentController, InstallationAssignmentController, WorkforceScheduleController],
  providers: [
    ProductionAssignmentService,
    InstallationAssignmentService,
    InstallScheduleReminderMonitor,
    WorkforceScheduleService,
  ],
  exports: [ProductionAssignmentService, InstallationAssignmentService],
})
export class ProductionAssignmentModule {}
