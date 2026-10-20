import { Module } from '@nestjs/common'
import { ProjectsService } from './projects.service'
import { ProjectsController } from './projects.controller'
import { QcEvidenceController } from './qc-evidence.controller'
import { QcEvidenceStorageService } from './qc-evidence-storage.service'

@Module({
  controllers: [ProjectsController, QcEvidenceController],
  providers: [ProjectsService, QcEvidenceStorageService],
  exports: [ProjectsService],
})
export class ProjectsModule {}
