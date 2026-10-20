/**
 * cut-list.module.ts - MODULE TỐI ƯU CẮT NHÔM
 *
 * Tại sao tách module riêng?
 *   Tối ưu cắt là 1 nghiệp vụ độc lập (đọc DoorCutItem, ghi CutListPlan), không nên
 *   nhét chung vào module door2D hay aluminum-profiles. Tách riêng giúp code gọn,
 *   dễ bảo trì và dễ phân quyền riêng.
 *
 * Không cần import PrismaModule vì PrismaModule đã khai báo @Global().
 * Không cần import AuthModule vì JwtAuthGuard dùng strategy 'jwt' đăng ký toàn cục.
 */
import { Module } from '@nestjs/common'
import { CutListController } from './cutlist.controller'
import { CutListService } from './cutlist.service'

@Module({
  controllers: [CutListController],
  providers: [CutListService],
  // Export để module khác (VD luồng tính giá, luồng xuất kho) có thể gọi lại nếu cần
  exports: [CutListService],
})
export class CutListModule {}
