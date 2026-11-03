import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger'
import { User, UserRole } from '@prisma/client'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { Roles } from '../../common/decorators/roles.decorator'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { DoorAssignmentsService } from './door-assignments.service'
import { AssignDoorsDto } from './dto/assign-doors.dto'

@ApiTags('Luồng 3-4: Phân công thợ theo từng bộ cửa')
@Controller('door-assignments')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class DoorAssignmentsController {
  constructor(private readonly service: DoorAssignmentsService) {}

  @Post('projects/:projectId/frame')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Giao từng bộ cửa cho thợ lắp khung kèm thời hạn (MANUFACTURING)',
    description:
      'Mỗi phần tử: doorId + installerId và thời hạn bằng durationHours, durationMinutes, hoặc cả hai (khi gửi cả hai, durationMinutes là phần lẻ 0-59). Ví dụ: 90 phút dùng durationMinutes: 90; 1 giờ 30 phút dùng durationHours: 1, durationMinutes: 30. Tổng thời hạn từ 1 phút đến 720 giờ. Nhiều thợ cùng làm 1 project, mỗi bộ cửa 1 thợ. Bộ cửa phải có đủ thanh nhôm đã cắt và QC đạt. Giao lại (đổi người / gia hạn) được khi task chưa bắt đầu hoặc đang REWORK; task hiện hành được cập nhật, không hủy/tạo task mới.',
  })
  assignFrame(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: AssignDoorsDto,
    @CurrentUser() user: User,
  ) {
    return this.service.assign(projectId, 'FRAME', dto, user.id)
  }

  @Post('projects/:projectId/site')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Giao từng bộ cửa (khung + kính) cho thợ thi công tại công trình kèm thời hạn',
    description:
      'Mỗi phần tử nhận durationHours, durationMinutes, hoặc cả hai (khi gửi cả hai, durationMinutes là phần lẻ 0-59). Ví dụ: 90 phút dùng durationMinutes: 90; 1 giờ 30 phút dùng durationHours: 1, durationMinutes: 30. Tổng thời hạn từ 1 phút đến 720 giờ. Dự án ở READY_TO_SHIP hoặc INSTALLING; bộ cửa phải đã QC khung đạt.',
  })
  assignSite(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: AssignDoorsDto,
    @CurrentUser() user: User,
  ) {
    return this.service.assign(projectId, 'SITE', dto, user.id)
  }

  @Post('projects/:projectId/cleaning')
  @Roles(UserRole.QC_INSPECTOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[QC / CHỦ XƯỞNG] Giao từng bộ cửa cho thợ lắp đi vệ sinh bàn giao kèm thời hạn',
    description:
      'Mỗi phần tử: doorId + installerId và thời hạn bằng durationHours, durationMinutes, hoặc cả hai (khi gửi cả hai, durationMinutes là phần lẻ 0-59). Tổng thời hạn từ 1 phút đến 720 giờ. Dự án ở INSTALLING, QC_PASSED hoặc HANDING_OVER; bộ cửa phải đã nghiệm thu lắp đặt đạt (siteQcStatus = PASSED) và chưa vệ sinh đạt. Dự án đang QC_PASSED sẽ tự chuyển HANDING_OVER sau lần giao đầu tiên. Giao lại (đổi người / gia hạn) được khi task chưa bắt đầu hoặc đang REWORK (QC trả về). Thợ bấm bắt đầu qua POST /projects/work-tasks/{taskId}/start rồi báo xong qua POST /door-assignments/tasks/{taskId}/complete-cleaning.',
  })
  assignCleaning(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: AssignDoorsDto,
    @CurrentUser() user: User,
  ) {
    return this.service.assign(projectId, 'CLEANING', dto, user.id)
  }

  @Get('projects/:projectId')
  @Roles(UserRole.SHOP_OWNER, UserRole.QC_INSPECTOR)
  @ApiOperation({ summary: '[CHỦ XƯỞNG / QC] Xem từng bộ cửa đang giao cho ai, hạn, trạng thái, quá hạn' })
  listByProject(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.service.listByProject(projectId)
  }

  @Get('my-tasks')
  @Roles(UserRole.ON_SITE_INSTALLER)
  @ApiOperation({ summary: '[THỢ] Danh sách bộ cửa được giao cho tôi (lắp khung + thi công)' })
  @ApiQuery({ name: 'projectId', required: false })
  myTasks(@CurrentUser() user: User, @Query('projectId') projectId?: string) {
    return this.service.myTasks(user.id, projectId)
  }

  @Post('tasks/:taskId/complete-site')
  @Roles(UserRole.ON_SITE_INSTALLER)
  @ApiOperation({
    summary: '[THỢ THI CÔNG] Báo đã thi công xong bộ cửa (khung + kính), chờ QC nghiệm thu',
    description:
      'Phải bấm bắt đầu qua POST /projects/work-tasks/{taskId}/start trước. Kính của bộ cửa phải đã DELIVERED. Lắp khung thì dùng PATCH /projects/{projectId}/cut-list/doors/{doorId}/assembled.',
  })
  completeSite(@Param('taskId', ParseUUIDPipe) taskId: string, @CurrentUser() user: User) {
    return this.service.completeSiteTask(taskId, user.id)
  }

  @Post('tasks/:taskId/complete-cleaning')
  @Roles(UserRole.ON_SITE_INSTALLER)
  @ApiOperation({
    summary: '[THỢ LẮP] Báo đã vệ sinh xong bộ cửa, chờ QC nghiệm thu vệ sinh bàn giao',
    description:
      'Phải bấm bắt đầu qua POST /projects/work-tasks/{taskId}/start trước. Task chuyển DONE, bộ cửa về handoverQcStatus = PENDING để QC chấm (POST /projects/{id}/qc/handover/doors/{doorId}). Bộ bị QC trả về (task REWORK) thì làm lại rồi báo xong lại bằng chính API này.',
  })
  completeCleaning(@Param('taskId', ParseUUIDPipe) taskId: string, @CurrentUser() user: User) {
    return this.service.completeCleaningTask(taskId, user.id)
  }
}
