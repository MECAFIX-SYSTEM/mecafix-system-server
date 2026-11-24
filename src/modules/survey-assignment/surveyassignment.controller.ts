import { Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'
import { User, UserRole } from '@prisma/client'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { Roles } from '../../common/decorators/roles.decorator'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { PreviewSurveySlotDto } from './dto/preview-survey-slot.dto'
import { SurveyAssignmentService } from './surveyassignment.service'

@ApiTags('Luồng 1: Tự động phân công thợ đo')
@Controller('survey-assignment')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class SurveyAssignmentController {
  constructor(private readonly service: SurveyAssignmentService) {}

  @Get('preview')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Xem trước kết quả phân công tự động cho một giờ hẹn đo (không ghi dữ liệu)',
    description:
      'Trả thợ đo / QC sẽ được gán, danh sách thợ rảnh, cờ surveyorConflict ("Chưa có người đo - Trùng lịch"), suggestedAt (mốc giờ trống gần nhất) và các cảnh báo mềm (ngoài giờ hành chính, thiếu quỹ giờ theo định mức 2-4-6 ngày). ' +
      'Chặn cứng (400) nếu expectedDeliveryAt không sau giờ hẹn đo + thời gian khóa ca đo.',
  })
  preview(@Query() query: PreviewSurveySlotDto) {
    return this.service.preview(query)
  }

  @Post('projects/:projectId/auto-assign')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Chạy lại phân công tự động thợ đo + QC cho dự án',
    description:
      'Dùng cho nút "Phân công lại" hoặc khi dự án đang bị cờ Trùng lịch. Dự án phải PENDING / SURVEYING, có surveyScheduledAt (không ở quá khứ) và thợ đo chưa bắt đầu khảo sát. Ưu tiên giữ thợ đo và QC hiện tại nếu họ vẫn rảnh.',
  })
  autoAssign(@Param('projectId', ParseUUIDPipe) projectId: string, @CurrentUser() user: User) {
    return this.service.autoAssign(projectId, user.id)
  }
}
