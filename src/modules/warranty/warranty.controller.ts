import { Controller, Get, Post, Body, Param, UseGuards } from '@nestjs/common'
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger'
import { WarrantyService } from './warranty.service'
import { CreateWarrantyTicketDto } from './dto/create-warranty-ticket.dto'
import { ResolveWarrantyTicketDto } from './dto/resolve-warranty-ticket.dto'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { Roles } from '../../common/decorators/roles.decorator'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { User, UserRole } from '@prisma/client'

@ApiTags('Luồng 4.1: Dịch Vụ Bảo Hành & Khắc Phục Sự Cố (Post-Handover Warranty)')
@Controller('warranty')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class WarrantyController {
  constructor(private readonly warrantyService: WarrantyService) {}

  @Post('projects/:projectId/tickets')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Tiếp nhận sự cố & Phân công thợ đi bảo hành',
    description:
      'Chủ xưởng tạo phiếu bảo hành cho từng bộ cửa cụ thể sau khi công trình đã bàn giao mà không làm thay đổi trạng thái nghiệm thu ban đầu.',
  })
  @ApiResponse({ status: 201, description: 'Tạo phiếu bảo hành thành công' })
  async createTicket(
    @Param('projectId') projectId: string,
    @Body() dto: CreateWarrantyTicketDto,
    @CurrentUser() user: User,
  ) {
    return this.warrantyService.createWarrantyTicket(projectId, dto, user.id)
  }

  @Get('my-tickets')
  @Roles(UserRole.ON_SITE_INSTALLER, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[THỢ LẮP] Xem danh sách các công trình cần đi bảo hành',
    description: 'Thợ xem danh sách cửa bị sự cố, hiện tượng lỗi khách phản ánh, địa chỉ và SĐT chủ nhà.',
  })
  @ApiResponse({ status: 200, description: 'Lấy danh sách thành công' })
  async getMyTickets(@CurrentUser() user: User) {
    return this.warrantyService.getMyWarrantyTickets(user.id)
  }

  @Post('tasks/:taskId/resolve')
  @Roles(UserRole.ON_SITE_INSTALLER)
  @ApiOperation({
    summary: '[THỢ LẮP] Xác nhận đã xử lý xong sự cố bảo hành',
    description: 'Tải ảnh hiện trường sau khi sửa lỗi (nâng cánh, bắn lại silicone), hoàn tất đóng phiếu bảo hành.',
  })
  @ApiResponse({ status: 200, description: 'Xác nhận xử lý thành công' })
  async resolveTicket(
    @Param('taskId') taskId: string,
    @Body() dto: ResolveWarrantyTicketDto,
    @CurrentUser() user: User,
  ) {
    return this.warrantyService.resolveWarrantyTicket(taskId, dto, user.id)
  }
}
