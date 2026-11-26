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
import { ShiftCloseController } from './shift-close.controller'
import { ShiftCloseService } from './shift-close.service'
import { WorkforceScheduleController } from './workforce-schedule.controller'
import { WorkforceScheduleService } from './workforce-schedule.service'

@Module({
  imports: [
    forwardRef(() => ProjectsModule),
    forwardRef(() => NotificationsModule),
    DoorAssignmentsModule,
    AutoAssignmentConfigModule,
  ],
  controllers: [
    ProductionAssignmentController,
    InstallationAssignmentController,
    WorkforceScheduleController,
    ShiftCloseController,
  ],
  providers: [
    ProductionAssignmentService,
    InstallationAssignmentService,
    InstallScheduleReminderMonitor,
    WorkforceScheduleService,
    ShiftCloseService,
  ],
  exports: [ProductionAssignmentService, InstallationAssignmentService, ShiftCloseService],
})
export class ProductionAssignmentModule {}
