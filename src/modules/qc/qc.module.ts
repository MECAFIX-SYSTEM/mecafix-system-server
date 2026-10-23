import { Module, forwardRef } from '@nestjs/common'
import { ProjectsModule } from '../projects/projects.module'
import { QcEvidenceController } from './qc-evidence.controller'
import { QcEvidenceStorageService } from './qc-evidence-storage.service'

@Module({
  imports: [forwardRef(() => ProjectsModule)],
  controllers: [QcEvidenceController],
  providers: [QcEvidenceStorageService],
  exports: [QcEvidenceStorageService],
})
export class QcModule {}
