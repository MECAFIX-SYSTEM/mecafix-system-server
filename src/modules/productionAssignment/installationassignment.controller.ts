import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger'
import { User, UserRole } from '@prisma/client'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator'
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

  @ApiPropertyOptional({
    type: () => [ChangeInstallDoorAssigneeDto],
    description:
      'Thợ chủ xưởng chọn tay theo từng bộ cửa sau khi xem preview-slot (phải nằm trong editableInstallers). Bỏ trống = hệ thống tự chia.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ChangeInstallDoorAssigneeDto)
  doors?: ChangeInstallDoorAssigneeDto[]

  @ApiPropertyOptional({
    nullable: true,
    description: 'QC hiện trường chủ xưởng chọn (phải nằm trong availableQcs của preview-slot). Bỏ trống = tự chọn.',
  })
  @IsOptional()
  @IsUUID('4')
  qcId?: string | null
}

export class PreviewInstallSlotDto {
  @ApiProperty({
    example: '2026-11-27T08:00:00+07:00',
    description: 'Giờ thi công cần xem trước (ISO 8601 kèm múi giờ). Khi gọi GET nhớ encode dấu + thành %2B.',
  })
  @IsDateString({ strict: true })
  installAt: string

  @ApiPropertyOptional({ description: 'ID dự án đang đặt lịch: bỏ qua chính dự án này khi quét trùng.' })
  @IsOptional()
  @IsUUID('all')
  projectId?: string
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

export class ChangeInstallDoorAssigneeDto {
  @ApiProperty({ description: 'ID bộ cửa đã được giao thợ thi công' })
  @IsUUID('all')
  doorId: string

  @ApiProperty({ description: 'Thợ thi công mới (phải nằm trong availableInstallers của preview-slot)' })
  @IsUUID('4')
  installerId: string
}

export class ChangeInstallAssigneesDto {
  @ApiPropertyOptional({
    type: [ChangeInstallDoorAssigneeDto],
    description: 'Đổi thợ theo từng bộ cửa. Giữ nguyên khung giờ cũ của bộ đó, chỉ đổi người.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ChangeInstallDoorAssigneeDto)
  doors?: ChangeInstallDoorAssigneeDto[]

  @ApiPropertyOptional({
    nullable: true,
    description: 'QC nghiệm thu hiện trường mới (phải nằm trong availableQcs). Bỏ trống = giữ nguyên; null = bỏ QC.',
  })
  @IsOptional()
  @IsUUID('4')
  qcId?: string | null
}

@ApiTags('Luồng 4: Thi công & QC hiện trường')
@Controller('install-assignment')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class InstallationAssignmentController {
  constructor(private readonly service: InstallationAssignmentService) {}

  @Get('my-appointments')
  @Roles(UserRole.SHOP_OWNER, UserRole.QC_INSPECTOR, UserRole.ON_SITE_INSTALLER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / QC / THỢ THI CÔNG] Xem lịch hẹn thi công (kể cả lịch tương lai chưa tới ngày)',
    description:
      'THỢ: chỉ lịch có bộ cửa giao cho mình. QC: lịch dự án mình là QC hiện trường. CHỦ XƯỞNG: mọi lịch (kèm lịch dự kiến chưa chốt, isOfficialSchedule = false). ' +
      'Mỗi lịch có: giờ hẹn, địa chỉ khách, QC, thợ + bộ cửa từng người, taskOpensAt (00:00 giờ VN của ngày hẹn, từ lúc này task tự hiện trong my-tasks), readyToStart và blockedReason.',
  })
  myAppointments(@CurrentUser() user: User) {
    return this.service.myAppointments({ id: user.id, role: user.role })
  }

  @Get('preview-slot')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Xem trước ca thi công: thợ rảnh, QC rảnh, dự án trùng, giờ gợi ý (không ghi DB)',
    description:
      'Gọi trước khi lưu lịch. hasConflict = true nghĩa là lưu lịch sẽ bị chặn (409). ' +
      'availableInstallers: thợ rảnh trong ca, mỗi thợ kèm appointmentsThatDay (các lịch gặp khách khác trong NGÀY) và isFreeAllDay. ' +
      'freeAllDayInstallers = số thợ cả ngày chưa có hẹn; canEditInstallers / canEditQc = true nghĩa là chủ xưởng được chọn người. ' +
      'availableQcs là QC rảnh; suggestedAt là giờ trống gần nhất. Chọn người xong gọi PATCH /install-assignment/projects/{id}/assignees.',
  })
  previewSlot(@Query() query: PreviewInstallSlotDto) {
    return this.service.previewSlot(query)
  }

  @Get('reschedule-needed')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Danh sách dự án đang chờ dời lịch thi công',
    description:
      'Dự án INSTALLING có installScheduledAt <= hiện tại và còn task thi công TODO chưa bắt đầu (thường sau khi chốt ca). ' +
      'doorsNotPassed = số bộ chưa nghiệm thu lắp đặt. Chủ xưởng chọn ngày mới qua PATCH /install-assignment/projects/{id}/schedule.',
  })
  rescheduleNeeded() {
    return this.service.rescheduleNeeded()
  }

  @Patch('projects/:projectId/schedule')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Nhập ngày giờ thi công chính thức, hệ thống tự giao thợ thi công + QC',
    description:
      'Chỉ khi dự án MANUFACTURING / READY_TO_SHIP / INSTALLING. Chặn cứng: giờ thi công phải > hiện tại, trước giờ bàn giao ít nhất 2 phút, đúng thứ tự các mốc. ' +
      'CHẶN CỨNG TRÙNG CA: nếu giờ thi công trùng ca (mỗi ca khóa installSlotLockMinutes) với dự án khác, hoặc không còn thợ thi công rảnh trong ca, trả 409 và KHÔNG lưu gì (không đổi lịch, không gỡ / giao lại nhân sự). Dùng GET /install-assignment/preview-slot để chọn giờ khác. ' +
      'Lưu thành công: NGÀY TƯƠNG LAI tự giao thợ thi công + QC ngay; muốn đổi người dùng PATCH /install-assignment/projects/{id}/assignees. ' +
      'HÔM NAY: ngoài giao thợ thi công còn kiểm tra sản xuất đã phân công chưa, chưa thì giao bù cho thợ rảnh (productionCheck). ' +
      'Việc lắp khung chưa bắt đầu mà hạn muộn hơn giờ thi công mới sẽ được gỡ để xếp lại. Thiếu người vẫn lưu thành công, xem `installAssignment`.',
  })
  updateSchedule(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: UpdateInstallScheduleDto,
    @CurrentUser() user: User,
  ) {
    return this.service.updateInstallSchedule(projectId, dto, user.id)
  }

  @Patch('projects/:projectId/assignees')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Đổi thợ thi công (theo bộ cửa) và/hoặc QC hiện trường sau khi đã có lịch thi công',
    description:
      'Dự án phải có lịch thi công chính thức. Thợ mới phải nằm trong availableInstallers, QC mới phải nằm trong availableQcs của ca thi công ' +
      '(không có lịch gặp khách / công trình khác trùng ca), nếu không trả 409 và KHÔNG ghi gì. ' +
      'Đổi thợ giữ nguyên khung giờ cũ của bộ cửa, chỉ cho bộ chưa bắt đầu hoặc đang REWORK. Bộ cửa chưa có task thì dùng POST /door-assignments/projects/{id}/site.',
  })
  changeAssignees(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: ChangeInstallAssigneesDto,
    @CurrentUser() user: User,
  ) {
    return this.service.changeAssignees(projectId, dto, user.id)
  }

  @Post('projects/:projectId/run')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Chạy lại / xem trước phân công thi công (thợ thi công theo bộ cửa + QC hiện trường)',
    description:
      'Dự án phải có lịch thi công chính thức. Bộ cửa đã có người nhận được giữ nguyên. Dùng cấu hình snapshot lúc chốt sản xuất. ' +
      '`dryRun: true` chỉ xem kế hoạch (kèm willYield: các việc lắp khung sẽ nhường).',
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
