import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger'
import { User, UserRole } from '@prisma/client'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { Roles } from '../../common/decorators/roles.decorator'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { DoorAssignmentsService } from './door-assignments.service'
import { AssignDoorsDto } from './dto/assign-doors.dto'
import { UpdateProjectScheduleDto } from './dto/update-project-schedule.dto'

const ASSIGN_DESCRIPTION = `
Mỗi phần tử: \`doorId\` + \`installerId\` + thời lượng (\`durationHours\`, \`durationMinutes\` hoặc cả hai, tổng 1 phút đến 720 giờ)
+ \`plannedStartAt\` (tùy chọn, giờ bắt đầu dự kiến).

- Dự án phải có đủ mốc thời gian (PATCH /door-assignments/projects/{id}/schedule).
- Giờ bắt đầu và giờ kết thúc phải nằm trong khung giờ của giai đoạn (xem GET .../schedule).
- Một thợ không được có hai việc chồng giờ (kể cả việc ở dự án khác). Chạm biên (việc này kết thúc đúng lúc việc kia bắt đầu) là hợp lệ.
- Không gửi \`plannedStartAt\`: server giữ khung giờ cũ nếu là giao lại, nếu không thì xếp vào mốc sớm nhất và nối tiếp các việc trước đó của cùng thợ theo thứ tự trong request.
- Giao lại (đổi người / gia hạn) chỉ được khi task chưa bắt đầu hoặc đang REWORK; task hiện hành được cập nhật, không tạo task mới.
- \`dryRun: true\` chỉ kiểm tra và trả lịch dự kiến, không ghi DB, không gửi thông báo.
`

@ApiTags('Luồng 3-4: Phân công thợ theo từng bộ cửa')
@Controller('door-assignments')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class DoorAssignmentsController {
  constructor(private readonly service: DoorAssignmentsService) {}

  // ---------------- Mốc thời gian dự án ----------------

  @Patch('projects/:projectId/schedule')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Đặt mốc: ngày hẹn đo, ngày hẹn thi công, ngày bàn giao',
    description:
      'Thứ tự bắt buộc: ngày tạo <= ngày hẹn đo < ngày hẹn thi công < ngày bàn giao. Chỉ gửi mốc cần đổi, các mốc còn lại giữ nguyên rồi kiểm tra lại cả chuỗi. ' +
      'Nếu mốc mới làm việc đã xếp lịch rơi ra ngoài khung giờ giai đoạn thì trả 409 kèm danh sách việc bị lệch (phải giao lại các việc đó trước).',
  })
  updateSchedule(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: UpdateProjectScheduleDto,
    @CurrentUser() user: User,
  ) {
    return this.service.updateSchedule(projectId, dto, user.id)
  }

  @Get('projects/:projectId/schedule')
  @Roles(UserRole.SHOP_OWNER, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / QC] Xem mốc thời gian dự án và khung giờ cho phép của 3 giai đoạn',
    description:
      'windows.frame: từ bây giờ đến ngày hẹn thi công. windows.site và windows.cleaning: từ ngày hẹn thi công đến ngày bàn giao. missing liệt kê mốc còn thiếu.',
  })
  getSchedule(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.service.getSchedule(projectId)
  }

  // ---------------- Giao việc 3 giai đoạn ----------------

  @Post('projects/:projectId/frame')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Giai đoạn 1: giao từng bộ cửa cho thợ lắp khung (hạn chót = ngày hẹn thi công)',
    description:
      'Dự án ở PRODUCTION_CONFIRMED hoặc MANUFACTURING (xếp lịch trước được; thợ chỉ bấm bắt đầu được khi dự án MANUFACTURING). ' +
      'Bộ cửa chưa QC khung đạt. Việc phải kết thúc trước ngày hẹn thi công.' +
      ASSIGN_DESCRIPTION,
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
    summary:
      '[CHỦ XƯỞNG] Giai đoạn 2: giao từng bộ cửa (khung + kính) cho thợ thi công (từ ngày hẹn thi công đến ngày bàn giao)',
    description:
      'Dự án từ PRODUCTION_CONFIRMED đến INSTALLING (thợ chỉ bấm bắt đầu được khi dự án INSTALLING). Bộ cửa chưa nghiệm thu lắp đặt đạt.' +
      ASSIGN_DESCRIPTION,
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
    summary:
      '[QC / CHỦ XƯỞNG] Giai đoạn 3: giao từng bộ cửa cho thợ vệ sinh bàn giao (sau thi công, trước ngày bàn giao)',
    description:
      'Dự án từ PRODUCTION_CONFIRMED đến HANDING_OVER. Nếu bộ cửa đã có task thi công chưa xong thì vệ sinh phải bắt đầu sau hạn thi công của bộ đó. ' +
      'Dự án đang QC_PASSED sẽ tự chuyển HANDING_OVER sau lần giao đầu tiên. Thợ bấm bắt đầu qua POST /projects/work-tasks/{taskId}/start rồi báo xong qua POST /door-assignments/tasks/{taskId}/complete-cleaning.' +
      ASSIGN_DESCRIPTION,
  })
  assignCleaning(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: AssignDoorsDto,
    @CurrentUser() user: User,
  ) {
    return this.service.assign(projectId, 'CLEANING', dto, user.id)
  }

  // ---------------- Xem ----------------

  @Get('projects/:projectId')
  @Roles(UserRole.SHOP_OWNER, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / QC] Xem từng bộ cửa đang giao cho ai, khung giờ, trạng thái, quá hạn, trễ giờ bắt đầu',
  })
  listByProject(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.service.listByProject(projectId)
  }

  @Get('my-tasks')
  @Roles(UserRole.ON_SITE_INSTALLER)
  @ApiOperation({
    summary: '[THỢ] Danh sách bộ cửa được giao cho tôi, xếp theo giờ bắt đầu dự kiến',
  })
  @ApiQuery({ name: 'projectId', required: false })
  myTasks(@CurrentUser() user: User, @Query('projectId') projectId?: string) {
    return this.service.myTasks(user.id, projectId)
  }

  @Get('installers/:installerId/schedule')
  @Roles(UserRole.SHOP_OWNER, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / QC] Xem lịch các việc chưa xong của một thợ (để tránh trùng giờ trước khi giao)',
  })
  @ApiQuery({ name: 'from', required: false, example: '2026-12-01T00:00:00+07:00' })
  @ApiQuery({ name: 'to', required: false, example: '2026-12-15T00:00:00+07:00' })
  installerSchedule(
    @Param('installerId', ParseUUIDPipe) installerId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.service.installerSchedule(installerId, from, to)
  }

  // ---------------- Thợ báo xong ----------------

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
