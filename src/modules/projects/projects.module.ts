import { Module, forwardRef } from '@nestjs/common'
import { ProjectsService } from './projects.service'
import { ProjectsController } from './projects.controller'
import { QcModule } from '../qc/qc.module'

@Module({
  imports: [forwardRef(() => QcModule)],
  controllers: [ProjectsController],
  providers: [ProjectsService],
  exports: [ProjectsService],
})
export class ProjectsModule {}
