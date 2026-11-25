import { Body, Controller, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger'
import { User, UserRole } from '@prisma/client'
import { IsBoolean, IsDateString, IsOptional, IsString, MaxLength } from 'class-validator'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { Roles } from '../../common/decorators/roles.decorator'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { InstallationAssignmentService } from './installationassignment.service'

export class UpdateInstallScheduleDto {
  @ApiProperty({
    example: '2026-12-05T08:00:00+07:00',
    description:
      'Ngày giờ bắt đầu thi công chính thức (ISO 8601 kèm múi giờ). Phải > hiện tại và trước ngày giờ bàn giao ít nhất 2 phút.',
  })
  @IsDateString({ strict: true })
  installScheduledAt: string

  @ApiPropertyOptional({
    example: '2026-12-12T17:00:00+07:00',
    description: 'Dời ngày giờ hẹn bàn giao nếu khách đổi lịch. Bỏ trống = giữ nguyên.',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  expectedDeliveryAt?: string

  @ApiPropertyOptional({ example: false, description: 'true = chỉ lưu lịch, KHÔNG tự phân công thợ + QC.' })
  @IsOptional()
  @IsBoolean()
  skipAutoAssign?: boolean
}

export class RunInstallAssignDto {
  @ApiPropertyOptional({
    example: true,
    description: 'true = chỉ xem trước kế hoạch, KHÔNG ghi DB, KHÔNG gửi thông báo.',
  })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean
}

export class EndShiftDto {
  @ApiPropertyOptional({
    example: 'Hôm nay xong 3 bộ, mai làm nốt 2 bộ còn lại',
    description: 'Ghi chú cuối ca (tùy chọn)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string
}

@ApiTags('Luồng 4: Thi công & QC hiện trường')
@Controller('install-assignment')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class InstallationAssignmentController {
  constructor(private readonly service: InstallationAssignmentService) {}

  @Patch('projects/:projectId/schedule')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Nhập ngày giờ thi công chính thức, hệ thống tự giao thợ thi công + QC',
    description:
      'Chỉ khi dự án MANUFACTURING / READY_TO_SHIP. Chặn cứng: giờ thi công phải > hiện tại, trước giờ bàn giao ít nhất 2 phút và đúng thứ tự các mốc. ' +
      'Cảnh báo mềm (vẫn lưu): sớm hơn hạn chót xưởng, ngoài giờ hành chính, việc lắp khung đang mở có hạn muộn hơn giờ thi công mới (trả trong `warnings`). ' +
      'Việc thi công đang chờ làm được dời theo lịch mới. Sau khi lưu, tự chạy phân công; thiếu người vẫn lưu thành công, xem `installAssignment`.',
  })
  updateSchedule(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: UpdateInstallScheduleDto,
    @CurrentUser() user: User,
  ) {
    return this.service.updateInstallSchedule(projectId, dto, user.id)
  }

  @Post('projects/:projectId/run')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Chạy lại / xem trước phân công thi công (thợ thi công theo bộ cửa + QC hiện trường)',
    description:
      'Dự án phải có lịch thi công chính thức. Bộ cửa đã có người nhận được giữ nguyên. Dùng cấu hình snapshot lúc chốt sản xuất. `dryRun: true` chỉ xem kế hoạch.',
  })
  run(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: RunInstallAssignDto,
    @CurrentUser() user: User,
  ) {
    return this.service.run(projectId, user.id, dto.dryRun ?? false)
  }

  @Post('projects/:projectId/end-shift')
  @Roles(UserRole.ON_SITE_INSTALLER)
  @ApiOperation({
    summary: '[THỢ THI CÔNG] Chốt ca cuối ngày (công trình làm nhiều ngày)',
    description:
      'Dự án phải INSTALLING và thợ có bộ cửa được giao. Hệ thống tính lại tiến độ, trả `progress.level` (NORMAL / YELLOW / RED) cùng số bộ còn lại. ' +
      'Vàng / Đỏ sẽ báo ngay cho chủ xưởng để bù tiến độ.',
  })
  endShift(@Param('projectId', ParseUUIDPipe) projectId: string, @Body() dto: EndShiftDto, @CurrentUser() user: User) {
    return this.service.endShift(projectId, user.id, dto.note)
  }
}
