import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger'
import { User, UserRole } from '@prisma/client'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { Roles } from '../../common/decorators/roles.decorator'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { GlassService } from './glassorder.service'
import { UpdateDoorGlassQuantityDto } from './dto/update-quantity-glass.dto'

@ApiTags('Luồng 2: Đặt kính')
@Controller('glass-orders')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class GlassController {
  constructor(private readonly glassService: GlassService) {}

  @Get('projects/:projectId')
  @Roles(UserRole.SHOP_OWNER, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: 'Số đo & số lượng kính của tất cả bộ cửa trong dự án, kèm trạng thái đặt từng bộ',
    description:
      'Mỗi bộ cửa có `glasses[]` gồm id, mã tem, vị trí, loại kính, status đặt hàng, qcStatus QC mới nhất (PENDING / PASSED / REJECTED), failReason theo từng tấm, qcTickets[] theo từng tấm (lịch sử biên bản, người kiểm, kết quả, checklist và ảnh minh chứng), rộng/cao (mm), số lượng. Dùng để FE hiển thị lý do lỗi và minh chứng QC trên đúng tấm kính, đồng thời xuất Excel. **SHOP_OWNER xem tất cả trạng thái; QC_INSPECTOR chỉ nhận các tấm kính có status đặt hàng = ORDERED hoặc DELIVERED.**',
  })
  @ApiResponse({ status: 200, description: 'Lấy danh sách kính thành công' })
  getProjectGlass(@Param('projectId', ParseUUIDPipe) projectId: string, @CurrentUser() user: User) {
    return this.glassService.getProjectGlass(projectId, user.role)
  }

  @Patch('doors/:doorId/quantities')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Cập nhật số lượng kính cho 1 bộ cửa',
    description:
      'Gửi `glasses: [{ glassItemId, quantity }]` cho các tấm kính của bộ cửa. Khi mọi tấm kính của bộ có số lượng >= 1 thì các tấm của bộ chuyển DoorGlassItem.status PENDING -> ORDERED và bị khóa. Khi tất cả bộ cửa của dự án đã ORDERED, hệ thống ghi snapshot đơn kính của dự án.',
  })
  @ApiResponse({ status: 200, description: 'Cập nhật thành công' })
  updateDoorQuantities(
    @Param('doorId', ParseUUIDPipe) doorId: string,
    @Body() dto: UpdateDoorGlassQuantityDto,
    @CurrentUser() user: User,
  ) {
    return this.glassService.updateDoorQuantities(doorId, dto, user.id)
  }
}
