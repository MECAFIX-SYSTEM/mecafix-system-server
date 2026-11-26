import { Body, Controller, Post, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger'
import { UserRole } from '@prisma/client'
import { IsDateString, IsOptional } from 'class-validator'
import { Roles } from '../../common/decorators/roles.decorator'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { ShiftCloseService } from './shift-close.service'

export class RunShiftCloseDto {
  @ApiPropertyOptional({
    example: '2026-11-27T17:00:00+07:00',
    description: 'Giả lập thời điểm chốt ca (dùng cho demo). Bỏ trống = bây giờ.',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  now?: string
}

@ApiTags('Luồng 3: Sản xuất & QC')
@Controller('shift-close')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class ShiftCloseController {
  constructor(private readonly service: ShiftCloseService) {}

  @Post('run')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Chốt ca ngay (dùng cho demo; hệ thống cũng tự chốt khi hết ca)',
    description:
      'Xưởng: việc cắt / lắp khung còn dở được dời sang giờ vào ca ngày mai, nối tiếp theo từng thợ. ' +
      'Thi công: việc IN_PROGRESS / REWORK của dự án INSTALLING về TODO (startedAt = null), cộng dồn giờ làm, báo đỏ chủ xưởng; chủ xưởng chọn ngày mới qua PATCH /install-assignment/projects/{id}/schedule. ' +
      'Đo: nhắc ca đo hôm nay chưa xong. Chạy lại không dời trùng.',
  })
  run(@Body() dto: RunShiftCloseDto) {
    return this.service.closeShift(dto.now ? new Date(dto.now) : new Date())
  }
}
