import { Module, forwardRef } from '@nestjs/common'
import { ProjectsModule } from '../projects/projects.module'
import { QcEvidenceController } from './qc-evidence.controller'
import { QcController } from './qc.controller'
import { QcEvidenceStorageService } from './qc-evidence-storage.service'

@Module({
  imports: [forwardRef(() => ProjectsModule)],
  controllers: [QcEvidenceController, QcController],
  providers: [QcEvidenceStorageService],
  exports: [QcEvidenceStorageService],
})
export class QcModule {}
