import { Controller, Get, Patch, Param, Query, UseGuards } from '@nestjs/common'
import { ApiTags, ApiOperation, ApiBearerAuth, ApiResponse } from '@nestjs/swagger'
import { NotificationsService } from './notifications.service'
import { QueryNotificationDto } from './dto/query-notification.dto'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'

@ApiTags('Thông báo (Notifications)')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'Lấy danh sách thông báo phân trang của user đăng nhập' })
  @ApiResponse({ status: 200, description: 'Lấy dữ liệu thành công' })
  async getMyNotifications(@CurrentUser('id') userId: string, @Query() query: QueryNotificationDto) {
    return this.notificationsService.findAllForUser(userId, query)
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Lấy số lượng thông báo chưa đọc' })
  async getUnreadCount(@CurrentUser('id') userId: string) {
    return this.notificationsService.getUnreadCount(userId)
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Đánh dấu 1 thông báo là đã đọc (ID là Mongo ObjectId)' })
  async markAsRead(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.notificationsService.markAsRead(id, userId)
  }

  @Patch('read-all')
  @ApiOperation({ summary: 'Đánh dấu toàn bộ thông báo của user là đã đọc' })
  async markAllAsRead(@CurrentUser('id') userId: string) {
    return this.notificationsService.markAllAsRead(userId)
  }
}
