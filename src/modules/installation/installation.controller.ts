import { Controller, Get, Post, Patch, Body, Param, UseGuards } from '@nestjs/common'
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger'
import { InstallationService } from './installation.service'
import { StartInstallationDto } from './dto/start-installation.dto'
import { UpdateInstallationProgressDto } from './dto/update-installation-progress.dto'
import { CreateSiteExpenseDto } from './dto/create-site-expense.dto'
import { SubmitSiteQcDto } from './dto/submit-site-qc.dto'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { Roles } from '../../common/decorators/roles.decorator'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { User, UserRole } from '@prisma/client'

@ApiTags('Luồng 4: Vận Chuyển & Lắp Đặt Tại Công Trình (Logistics & Installation)')
@Controller('installation')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class InstallationController {
  constructor(private readonly installationService: InstallationService) {}

  @Get('my-tasks')
  @Roles(UserRole.ON_SITE_INSTALLER, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[THỢ LẮP] Xem danh sách việc lắp đặt và checklist đồ nghề mẫu',
    description: 'Thợ mở app kiểm tra danh sách cửa cần lắp và các đồ nghề cần mang theo trước khi lên xe.',
  })
  @ApiResponse({ status: 200, description: 'Lấy danh sách thành công' })
  async getMyTasks(@CurrentUser() user: User) {
    return this.installationService.getMyInstallationTasks(user.id)
  }

  @Post('tasks/:id/start')
  @Roles(UserRole.ON_SITE_INSTALLER, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[BƯỚC 1 - THỢ LẮP] Kiểm đồ nghề & Bắt đầu tính giờ thi công',
    description:
      'Gửi checklist đồ nghề và ảnh chụp xe hàng; hệ thống lưu các thông tin này trong lịch sử audit, bắt đầu task và chuyển dự án sang INSTALLING nếu dự án đang READY_TO_SHIP.',
  })
  @ApiResponse({ status: 200, description: 'Bắt đầu thi công thành công' })
  async startInstallation(@Param('id') taskId: string, @Body() dto: StartInstallationDto, @CurrentUser() user: User) {
    return this.installationService.startInstallation(taskId, dto, user.id)
  }

  @Patch('tasks/:id/progress')
  @Roles(UserRole.ON_SITE_INSTALLER, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[BƯỚC 2 - THỢ LẮP] Tải ảnh tiến độ hiện trường & cập nhật số lượng',
    description: 'Tải ảnh bắn keo bọt, đi keo silicone, dựng khung bao cửa realtime.',
  })
  @ApiResponse({ status: 200, description: 'Cập nhật tiến độ thành công' })
  async updateProgress(
    @Param('id') taskId: string,
    @Body() dto: UpdateInstallationProgressDto,
    @CurrentUser() user: User,
  ) {
    return this.installationService.updateProgress(taskId, dto, user.id)
  }

  @Post('tasks/:id/complete')
  @Roles(UserRole.ON_SITE_INSTALLER, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[BƯỚC 2 - THỢ LẮP] Báo cáo hoàn thành lắp đặt',
    description: 'Chốt thời gian hoàn thành (Timer), chuyển task sang DONE và chờ QC hiện trường đến nghiệm thu.',
  })
  @ApiResponse({ status: 200, description: 'Báo cáo hoàn thành thành công' })
  async completeInstallation(@Param('id') taskId: string, @CurrentUser() user: User) {
    return this.installationService.completeInstallation(taskId, user.id)
  }

  @Post('projects/:projectId/expenses')
  @Roles(UserRole.ON_SITE_INSTALLER, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[BƯỚC 3 - THỢ LẮP] Gửi chi phí phát sinh thực tế',
    description: 'Khai báo chi phí xe ba gác, bốc vác tầng cao, mua thêm ốc vít/keo kèm ảnh hóa đơn.',
  })
  @ApiResponse({ status: 201, description: 'Ghi nhận chi phí phát sinh thành công' })
  async createExpense(
    @Param('projectId') projectId: string,
    @Body() dto: CreateSiteExpenseDto,
    @CurrentUser() user: User,
  ) {
    return this.installationService.createSiteExpense(projectId, dto, user.id)
  }

  @Post('projects/:projectId/qc')
  @Roles(UserRole.QC_INSPECTOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[BƯỚC 4 - ON-SITE QC] Nghiệm thu kỹ thuật hiện trường (Chốt chặn QC)',
    description:
      'QC kiểm tra nivo, đường keo silicone, đóng mở. Nếu ĐẠT -> Dự án lên QC_PASSED. Nếu KHÔNG ĐẠT -> Đẩy task về REWORK.',
  })
  @ApiResponse({ status: 200, description: 'Xử lý nghiệm thu kỹ thuật thành công' })
  async submitQc(@Param('projectId') projectId: string, @Body() dto: SubmitSiteQcDto, @CurrentUser() user: User) {
    return this.installationService.submitSiteQc(projectId, dto, user.id)
  }
}
