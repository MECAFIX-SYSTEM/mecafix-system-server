import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'
import { User, UserRole } from '@prisma/client'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { Roles } from '../../common/decorators/roles.decorator'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { ChangeSurveyAssigneeDto } from './dto/change-survey-assignee.dto'
import { PreviewSurveySlotDto } from './dto/preview-survey-slot.dto'
import { SurveyAssignmentService } from './surveyassignment.service'

@ApiTags('Luồng 1: Tự động phân công thợ đo')
@Controller('survey-assignment')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class SurveyAssignmentController {
  constructor(private readonly service: SurveyAssignmentService) {}

  @Get('my-appointments')
  @Roles(UserRole.SHOP_OWNER, UserRole.SURVEYOR, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / THỢ ĐO / QC] Xem lịch hẹn đo (kể cả lịch tương lai chưa tới ngày)',
    description:
      'THỢ ĐO: ca đo giao cho mình. QC: ca đo mình đi cùng. CHỦ XƯỞNG: tất cả (needsAttention = true là ca "Chưa có người đo - Trùng lịch"). ' +
      'Mỗi lịch có giờ hẹn, giờ kết thúc ca, địa chỉ khách, thợ đo, QC, trạng thái task và taskOpensAt (từ 00:00 giờ VN của ngày hẹn công trình tự hiện ở danh sách việc của thợ đo).',
  })
  myAppointments(@CurrentUser() user: User) {
    return this.service.myAppointments({ id: user.id, role: user.role })
  }

  @Get('preview')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Xem trước kết quả phân công tự động cho một giờ hẹn đo (không ghi dữ liệu)',
    description:
      'Trả thợ đo / QC sẽ được gán, danh sách thợ rảnh trong ca (availableSurveyors, kèm appointmentsThatDay = số ca đo khác của thợ đó trong NGÀY), ' +
      'danh sách QC rảnh (availableQcs), cờ canEditSurveyor / canEditQc (true = chủ xưởng được chọn người khác), ' +
      'cờ surveyorConflict ("Chưa có người đo - Trùng lịch"), suggestedAt (mốc giờ trống gần nhất) và các cảnh báo mềm. ' +
      'Chặn cứng (400) nếu expectedDeliveryAt không sau giờ hẹn đo + thời gian khóa ca đo. ' +
      'Chọn người xong thì gọi PATCH /survey-assignment/projects/{id}/assignee.',
  })
  preview(@Query() query: PreviewSurveySlotDto) {
    return this.service.preview(query)
  }

  @Post('projects/:projectId/auto-assign')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Chạy lại phân công tự động thợ đo + QC cho dự án',
    description:
      'Dùng cho nút "Phân công lại" hoặc khi dự án đang bị cờ Trùng lịch. Dự án phải PENDING / SURVEYING, có surveyScheduledAt (không ở quá khứ) và thợ đo chưa bắt đầu khảo sát. Ưu tiên giữ thợ đo và QC hiện tại nếu họ vẫn rảnh. ' +
      'Response trả thêm availableSurveyors / availableQcs để chủ xưởng đổi người nếu muốn.',
  })
  autoAssign(@Param('projectId', ParseUUIDPipe) projectId: string, @CurrentUser() user: User) {
    return this.service.autoAssign(projectId, user.id)
  }

  @Patch('projects/:projectId/assignee')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Đổi thợ đo và/hoặc QC đi cùng cho ca đo đã đặt lịch (có kiểm tra trùng ca)',
    description:
      'Giữ nguyên giờ hẹn đo, thời hạn = thời gian khóa ca đo hiện hành. Chỉ nhận người nằm trong availableSurveyors / availableQcs của ca đó ' +
      '(không có lịch đo khác trùng ca), nếu không trả 409 và KHÔNG ghi gì. Dự án phải PENDING / SURVEYING, thợ cũ chưa bắt đầu khảo sát. ' +
      'Dùng được cho cả ngày tương lai lẫn hôm nay.',
  })
  changeAssignee(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: ChangeSurveyAssigneeDto,
    @CurrentUser() user: User,
  ) {
    return this.service.changeAssignee(projectId, dto, user.id)
  }
}
