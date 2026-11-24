import { Body, Controller, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common'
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

  @Post('projects/:projectId/run')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Chạy (lại) phân công tự động khi sản xuất: thợ cắt + QC + thợ lắp khung',
    description:
      'Dự án phải ở MANUFACTURING và đã có hạn chót xưởng. Hệ thống chia quỹ giờ thành chặng cắt (kiểm tra nhôm + cắt) và chặng lắp khung, ' +
      'chọn thợ rảnh ít việc nhất theo từng chặng, ưu tiên QC đã đi đo. Phần nào đã giao thì giữ nguyên. ' +
      'Dùng khi lần tự động lúc chốt sản xuất thiếu người (xem productionAssignmentReport). `dryRun: true` chỉ xem kế hoạch.',
  })
  run(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: RunProductionAssignDto,
    @CurrentUser() user: User,
  ) {
    return this.service.run(projectId, user.id, dto.dryRun ?? false)
  }
}
