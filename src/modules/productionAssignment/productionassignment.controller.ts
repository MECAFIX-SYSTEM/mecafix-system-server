import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger'
import { User, UserRole } from '@prisma/client'
import { IsBoolean, IsOptional } from 'class-validator'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { Roles } from '../../common/decorators/roles.decorator'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { ProductionAssignmentService } from './productionassignment.service'

export class RunProductionAssignDto {
  @ApiPropertyOptional({
    example: true,
    description: 'true = chỉ xem trước kế hoạch, KHÔNG ghi DB, KHÔNG gửi thông báo.',
  })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean
}

@ApiTags('Luồng 3: Sản xuất & QC')
@Controller('production-assignment')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class ProductionAssignmentController {
  constructor(private readonly service: ProductionAssignmentService) {}

  @Get('projects/:projectId/preview-confirm')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Xem trước cảnh báo TRƯỚC KHI bấm chốt sản xuất (không ghi DB)',
    description:
      'Dự án QUOTED (hoặc MANUFACTURING để xem lại). Trả canConfirm / errors (thiếu ngày bàn giao, giờ lắp đặt cố định sai thứ tự...), ' +
      'warnings (chốt ngoài giờ làm / trong ngưỡng cuối ca, quỹ giờ LÀM VIỆC thật thấp hơn mức chuẩn, ĐƠN GẤP, mỗi bộ cửa dưới 15 phút), ' +
      'shiftNotice, khung giờ giao việc dự kiến, hạn chót xưởng, số giờ làm việc thật còn lại. FE gọi trước khi gọi POST /projects/{id}/confirm-production.',
  })
  previewConfirm(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.service.previewConfirmation(projectId)
  }

  @Post('projects/:projectId/run')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Chạy (lại) phân công tự động khi sản xuất: thợ cắt + QC + thợ lắp khung',
    description:
      'Dự án phải ở MANUFACTURING và đã có hạn chót xưởng. Mọi thợ cắt và thợ lắp khung cùng nhận khung giờ [bắt đầu, hạn chót hiệu lực], chọn người ít việc nhất, ưu tiên QC đã đi đo. ' +
      'Phần nào đã giao thì giữ nguyên. Dùng khi lần tự động lúc chốt sản xuất thiếu người (xem productionAssignmentReport). `dryRun: true` chỉ xem kế hoạch.',
  })
  run(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: RunProductionAssignDto,
    @CurrentUser() user: User,
  ) {
    return this.service.run(projectId, user.id, dto.dryRun ?? false)
  }

  @Post('top-up')
  @Roles(UserRole.SHOP_OWNER, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / QC] Chạy ngay: dự án sản xuất nào thiếu thợ cắt / QC / thợ lắp khung thì tự bổ sung',
    description:
      'Quét mọi dự án MANUFACTURING. Trả từng dự án: OK (đã đủ), NOT_NEEDED (không thiếu), FAILED (kèm lý do). ' +
      'Nếu đang có lượt chạy khác thì trả skipped + queued và hệ thống chạy lại ngay sau lượt đó.',
  })
  topUpAll() {
    return this.service.topUpAllNow()
  }

  @Post('projects/:projectId/top-up')
  @Roles(UserRole.SHOP_OWNER, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / QC] Bổ sung thợ còn thiếu cho MỘT dự án sản xuất',
    description:
      'Không thiếu gì thì trả skipped. Lỗi (hạn chót đã qua, hết ca...) được ghi vào productionAssignmentReport.lastTopUpError.',
  })
  topUpProject(@Param('projectId', ParseUUIDPipe) projectId: string, @CurrentUser() user: User) {
    return this.service.topUpProject(projectId, user.id)
  }
}
