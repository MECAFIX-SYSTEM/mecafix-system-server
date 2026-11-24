import { Module, forwardRef } from '@nestjs/common'
import { NotificationsModule } from '../notifications/notifications.module'
import { AutoAssignmentConfigModule } from '../system-config/autoassignmentconfig.module'
import { SurveyAssignmentController } from './surveyassignment.controller'
import { SurveyAssignmentService } from './surveyassignment.service'

/** PrismaModule là @Global() nên không cần import lại */
@Module({
  imports: [AutoAssignmentConfigModule, forwardRef(() => NotificationsModule)],
  controllers: [SurveyAssignmentController],
  providers: [SurveyAssignmentService],
  exports: [SurveyAssignmentService],
})
export class SurveyAssignmentModule {}
