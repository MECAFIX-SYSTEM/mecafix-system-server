/**
 * cut-list.module.ts - MODULE TỐI ƯU CẮT NHÔM + THEO DÕI CẮT / QC / RÁP TỪNG THANH
 *
 * Import QcModule để dùng QcEvidenceStorageService (xác minh ảnh minh chứng khi QC từng thanh).
 * Không cần import PrismaModule vì PrismaModule đã khai báo @Global().
 * Không cần import AuthModule vì JwtAuthGuard dùng strategy 'jwt' đăng ký toàn cục.
 */
import { Module, forwardRef } from '@nestjs/common'
import { QcModule } from '../qc/qc.module'
import { CutListController } from './cutlist.controller'
import { CutListService } from './cutlist.service'
import { NotificationsModule } from '../notifications/notifications.module'

@Module({
  imports: [forwardRef(() => QcModule), forwardRef(() => NotificationsModule)],
  controllers: [CutListController],
  providers: [CutListService],
  exports: [CutListService],
})
export class CutListModule {}
