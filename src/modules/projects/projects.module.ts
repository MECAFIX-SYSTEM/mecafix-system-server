import { Module, forwardRef } from '@nestjs/common'
import { CutListModule } from '../doorCutItem/cutlist.module'
import { NotificationsModule } from '../notifications/notifications.module'
import { QcModule } from '../qc/qc.module'
import { SurveyAssignmentModule } from '../survey-assignment/surveyassignment.module'
import { ProjectsController } from './projects.controller'
import { ProjectsService } from './projects.service'
import { WorkTaskDeadlineMonitor } from './work-task-deadline-monitor.service'

@Module({
  imports: [
    forwardRef(() => QcModule),
    forwardRef(() => NotificationsModule),
    forwardRef(() => SurveyAssignmentModule),
    forwardRef(() => CutListModule),
  ],
  controllers: [ProjectsController],
  providers: [ProjectsService, WorkTaskDeadlineMonitor],
  exports: [ProjectsService],
})
export class ProjectsModule {}
