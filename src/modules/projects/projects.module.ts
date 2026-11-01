import { Module, forwardRef } from '@nestjs/common'
import { ProjectsService } from './projects.service'
import { ProjectsController } from './projects.controller'
import { QcModule } from '../qc/qc.module'
import { NotificationsModule } from '../notifications/notifications.module'
import { WorkTaskDeadlineMonitor } from './work-task-deadline-monitor.service'

@Module({
  imports: [forwardRef(() => QcModule), forwardRef(() => NotificationsModule)],
  controllers: [ProjectsController],
  providers: [ProjectsService, WorkTaskDeadlineMonitor],
  exports: [ProjectsService],
})
export class ProjectsModule {}
