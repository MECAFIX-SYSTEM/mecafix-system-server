import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger'
import { UserRole } from '@prisma/client'
import { Transform } from 'class-transformer'
import { IsBoolean, IsDateString, IsEnum, IsOptional, Matches } from 'class-validator'
import { Roles } from '../../common/decorators/roles.decorator'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { WorkforceScheduleService } from './workforce-schedule.service'

export class QueryWorkforceScheduleDto {
  @ApiPropertyOptional({ example: '2026-11-26', description: 'Ngày cần xem (giờ VN). Bỏ trống = hôm nay.' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date phải có dạng YYYY-MM-DD' })
  date?: string

  @ApiPropertyOptional({ example: '2026-11-26T08:00:00+07:00', description: 'Dùng cùng "to" thay cho "date".' })
  @IsOptional()
  @IsDateString({ strict: true })
  from?: string

  @ApiPropertyOptional({ example: '2026-11-27T17:30:00+07:00' })
  @IsOptional()
  @IsDateString({ strict: true })
  to?: string

  @ApiPropertyOptional({
    enum: [UserRole.SURVEYOR, UserRole.WORKSHOP_FABRICATOR, UserRole.ON_SITE_INSTALLER, UserRole.QC_INSPECTOR],
  })
  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole

  @ApiPropertyOptional({ type: Boolean, description: 'true = chỉ liệt kê người đang bận trong khoảng này' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => value === 'true' || value === true)
  @IsBoolean()
  onlyBusy?: boolean
}

@ApiTags('Luồng 3: Sản xuất & QC')
@Controller('workforce')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class WorkforceScheduleController {
  constructor(private readonly service: WorkforceScheduleService) {}

  @Get('schedule')
  @Roles(UserRole.SHOP_OWNER, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / QC] Xem nhân sự (thợ đo, thợ cắt, thợ lắp, QC) đang làm dự án nào trong 1 ngày / khoảng giờ',
    description:
      'Mỗi người kèm: isFree, các việc chiếm lịch trong khoảng (dự án, loại việc, bộ cửa, giờ bắt đầu/hạn), ' +
      'việc của QC (đi đo / phụ trách sản xuất / nghiệm thu hiện trường) và số việc đang mở nằm ngoài khoảng. ' +
      'Truyền `date` (YYYY-MM-DD, giờ VN) hoặc cặp `from` + `to`. Có thể lọc `role`, `onlyBusy`.',
  })
  schedule(@Query() query: QueryWorkforceScheduleDto) {
    return this.service.getSchedule(query)
  }

  @Get('projects/:projectId/assignment-diagnosis')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Chẩn đoán vì sao tự phân công sản xuất báo thiếu nhân sự',
    description:
      'Tính lại đúng khung giờ của ProductionAssignmentService.run() (chặng cắt, chặng lắp khung, hạn chót hiệu lực). ' +
      'Với từng thợ cắt / thợ lắp trả về việc nào của dự án nào đang chặn họ (blockers), bộ cửa nào không ai rảnh, và danh sách `issues` tóm tắt nguyên nhân.',
  })
  diagnose(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.service.diagnoseProduction(projectId)
  }
}
