import { Module } from '@nestjs/common'
import { AutoAssignmentConfigController } from './autoassignmentconfig.controller'
import { AutoAssignmentConfigService } from './autoassignmentconfig.service'

/** PrismaModule đã @Global() nên không cần import lại */
@Module({
  controllers: [AutoAssignmentConfigController],
  providers: [AutoAssignmentConfigService],
  exports: [AutoAssignmentConfigService],
})
export class AutoAssignmentConfigModule {}
