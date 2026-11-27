import { Module, forwardRef } from '@nestjs/common'
import { CutListModule } from '../doorCutItem/cutlist.module'
import { NotificationsModule } from '../notifications/notifications.module'
import { QcModule } from '../qc/qc.module'
import { SurveyAssignmentModule } from '../survey-assignment/surveyassignment.module'
import { ProjectsController } from './projects.controller'
import { ProjectsService } from './projects.service'
import { WorkTaskDeadlineMonitor } from './work-task-deadline-monitor.service'
import { ProductionAssignmentModule } from '../productionAssignment/productionassignment.module'
import { DoorVariantsModule } from '../door-variants/door-variants.module'

@Module({
  imports: [
    forwardRef(() => QcModule),
    forwardRef(() => NotificationsModule),
    forwardRef(() => SurveyAssignmentModule),
    forwardRef(() => CutListModule),
    forwardRef(() => ProductionAssignmentModule),
    DoorVariantsModule,
  ],
  controllers: [ProjectsController],
  providers: [ProjectsService, WorkTaskDeadlineMonitor],
  exports: [ProjectsService],
})
export class ProjectsModule {}
