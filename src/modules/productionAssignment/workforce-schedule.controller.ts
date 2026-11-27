import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger'
import { User, UserRole } from '@prisma/client'
import { Transform } from 'class-transformer'
import { IsBoolean, IsDateString, IsEnum, IsOptional, Matches } from 'class-validator'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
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

export class QueryWorkforceOverviewDto {
  @ApiPropertyOptional({
    example: '2026-11-27',
    description: 'Xem đúng 1 ngày (giờ VN). Bỏ trống cả date/from/to = hôm nay + 7 ngày.',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date phải có dạng YYYY-MM-DD' })
  date?: string

  @ApiPropertyOptional({ example: '2026-11-27T00:00:00+07:00', description: 'Dùng cùng "to". Tối đa 31 ngày.' })
  @IsOptional()
  @IsDateString({ strict: true })
  from?: string

  @ApiPropertyOptional({ example: '2026-12-04T00:00:00+07:00' })
  @IsOptional()
  @IsDateString({ strict: true })
  to?: string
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

  @Get('overview')
  @Roles(UserRole.SHOP_OWNER, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / QC] Tổng quan lịch phân công hôm nay + tương lai và các việc cần xử lý',
    description:
      'Một API thay cho việc mở từng dự án. Không truyền gì = hôm nay + 7 ngày; hoặc `date`, hoặc `from` + `to` (tối đa 31 ngày). ' +
      'Trả: summary (số liệu + đếm theo loại cảnh báo), attention (danh sách việc cần xử lý, RED trước YELLOW, kèm projectId), ' +
      'days (lịch theo ngày giờ VN: việc của thợ, ca đo chưa có người, hẹn thi công, bàn giao). ' +
      'Cảnh báo gồm: chưa có người đo, chưa có thợ cắt / QC / thợ lắp khung, bộ cửa chưa có thợ thi công, chưa có lịch thi công, tới ngày thi công mà chưa xuất xưởng, tự bù thợ thất bại, việc quá hạn, việc trễ giờ bắt đầu.',
  })
  overview(@Query() query: QueryWorkforceOverviewDto) {
    return this.service.getOverview(query)
  }

  @Get('my-upcoming')
  @Roles(UserRole.SURVEYOR, UserRole.ON_SITE_INSTALLER, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[THỢ ĐO / THỢ THI CÔNG / QC] Xem trước lịch làm việc của MÌNH (hôm nay + các ngày tương lai)',
    description:
      'Gộp ca đo, thi công, vệ sinh bàn giao của chính người gọi; QC thêm ca đo đi cùng và công trình nghiệm thu hiện trường. ' +
      'Không truyền gì = hôm nay + 7 ngày; hoặc `date` (YYYY-MM-DD), hoặc `from` + `to` (tối đa 31 ngày). ' +
      'Trả: days[] (theo ngày giờ VN, mỗi item có giờ bắt đầu / hạn, mã dự án, khách + SĐT + địa chỉ, warnings), ' +
      'owners[] (tên + SĐT chủ xưởng để gọi báo trước). Việc xưởng (cắt nhôm, lắp khung) không có lịch hẹn nên không nằm ở đây.',
  })
  myUpcoming(@Query() query: QueryWorkforceOverviewDto, @CurrentUser() user: User) {
    return this.service.myUpcoming({ id: user.id, role: user.role }, query)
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
