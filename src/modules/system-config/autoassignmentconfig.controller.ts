import { Body, Controller, Get, Patch, Post, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger'
import { User, UserRole } from '@prisma/client'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { Roles } from '../../common/decorators/roles.decorator'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { AutoAssignmentConfigService } from './autoassignmentconfig.service'
import { UpdateAutoAssignmentConfigDto } from './dto/update-auto-assignment-config.dto'

@ApiTags('Cấu hình hệ thống: Phân công tự động')
@Controller('system-config/auto-assignment')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class AutoAssignmentConfigController {
  constructor(private readonly service: AutoAssignmentConfigService) {}

  @Get()
  @Roles(UserRole.SHOP_OWNER, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / QC] Xem cấu hình phân công tự động hiện hành',
    description:
      'Trả config hiện hành, defaults (để FE hiện giá trị chuẩn bên cạnh), thời điểm và người cập nhật gần nhất. Chưa có dữ liệu thì hệ thống tự tạo bằng giá trị mặc định.',
  })
  @ApiResponse({ status: 200, description: 'Cấu hình hiện hành' })
  get() {
    return this.service.view()
  }

  @Post('preview')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Xem trước tác động của cấu hình mới (KHÔNG ghi DB)',
    description:
      'Gửi cùng body với PATCH. Trả valid / errors (lỗi chặn cứng), changes, warnings (cảnh báo mềm: ca đo / thi công dài hơn hoặc bằng cả ngày làm, ngưỡng cuối ca quá lớn, ' +
      'bây giờ đang ngoài giờ / trong ngưỡng cuối ca theo cấu hình mới...) và impact (các lịch hẹn đo / thi công tương lai không còn nằm gọn trong giờ hành chính, số việc xưởng sẽ bị dời). ' +
      'FE gọi API này khi chủ xưởng sửa form, hiện cảnh báo rồi mới cho bấm Lưu (PATCH).',
  })
  @ApiBody({
    type: UpdateAutoAssignmentConfigDto,
    examples: {
      'Giờ làm 08:00-11:00, cảnh báo cuối ca 60 phút': {
        value: { workDayStart: '08:00', workDayEnd: '11:00', shiftEndWarningMinutes: 60 },
      },
      'Ca đo 4 tiếng': { value: { surveySlotLockMinutes: 240 } },
    },
  })
  @ApiResponse({ status: 200, description: 'Kết quả xem trước, không ghi dữ liệu' })
  preview(@Body() dto: UpdateAutoAssignmentConfigDto) {
    return this.service.preview(dto)
  }

  @Patch()
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Chỉnh cấu hình phân công tự động',
    description:
      'Chỉ gửi thông số cần đổi. Tỷ lệ Sản xuất/Thi công luôn đủ 100% (gửi 1 bên thì bên kia tự bù). ' +
      'Không hồi tố: chỉ áp dụng cho đơn mới đặt lịch đo hoặc mới xác nhận sản xuất từ lúc lưu; đơn đang chạy giữ nguyên mốc thời gian và nhân sự. ' +
      'Riêng giờ hành chính (workDayStart, workDayEnd) và shiftEndWarningMinutes: đổi xong hệ thống dời việc xưởng chưa bắt đầu và giao bù ngay cho dự án còn thiếu thợ. ' +
      'Response có thêm `warnings` (cảnh báo mềm). Nên gọi POST /system-config/auto-assignment/preview trước.',
  })
  @ApiBody({
    type: UpdateAutoAssignmentConfigDto,
    examples: {
      'Đổi tỷ lệ 70/30': { value: { manufacturingPercent: 70 } },
      'Đổi định mức đơn nhỏ': { value: { smallOrderMaxDoors: 3, smallOrderMinHours: 36 } },
      'Đổi ca đo 2 tiếng, giờ làm 07:30-17:00': {
        value: { surveySlotLockMinutes: 120, workDayStart: '07:30', workDayEnd: '17:00' },
      },
      'Cảnh báo chốt trước hết ca 90 phút': { value: { shiftEndWarningMinutes: 90 } },
    },
  })
  @ApiResponse({ status: 200, description: 'Đã lưu cấu hình' })
  @ApiResponse({ status: 400, description: 'Thông số không hợp lệ (tổng % khác 100, ngưỡng không tăng dần...)' })
  update(@Body() dto: UpdateAutoAssignmentConfigDto, @CurrentUser() user: User) {
    return this.service.update(dto, user.id)
  }

  @Post('reset')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Khôi phục mặc định',
    description:
      'Đưa toàn bộ thông số về chuẩn ban đầu: 60/40, định mức 2-4-6 ngày, ca đo 3 tiếng, 1 QC, cảnh báo 25%, 08:00-17:30, cảnh báo chốt trước hết ca 60 phút.',
  })
  reset(@CurrentUser() user: User) {
    return this.service.reset(user.id)
  }
}
