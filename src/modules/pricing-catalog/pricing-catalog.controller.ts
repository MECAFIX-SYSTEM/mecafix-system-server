import { Body, Controller, Get, Param, ParseEnumPipe, Patch, UseGuards } from '@nestjs/common'
import { AluminumSystem, GlassType, User, UserRole } from '@prisma/client'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { Roles } from '../../common/decorators/roles.decorator'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { UpdateAluminumSystemDto } from './dto/update-aluminum-system.dto'
import { UpdateGlassTypeDto } from './dto/update-glass-type.dto'
import { PricingCatalogService } from './pricing-catalog.service'

@ApiTags('Danh mục giá hệ nhôm và kính')
@Controller('pricing-catalog')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class PricingCatalogController {
  constructor(private readonly service: PricingCatalogService) {}

  @Get('aluminum-systems')
  @Roles(UserRole.SHOP_OWNER, UserRole.SURVEYOR)
  @ApiOperation({
    summary: 'Danh sách hệ nhôm, công thức khảo sát và giá khung theo m²',
    description:
      'Chỉ các hệ nhôm đang bật (isActive=true) được trả về cho thợ đo; chủ xưởng cũng xem được hệ đang tắt.',
  })
  listAluminumSystems(@CurrentUser() user: User) {
    return this.service.listAluminumSystems(user.role === UserRole.SHOP_OWNER)
  }

  @Patch('aluminum-systems/:system')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Cập nhật công thức và giá khung hệ nhôm',
    description: 'Việc cập nhật catalog chỉ áp dụng cho bộ cửa tạo mới sau đó; giá đã snapshot trên cửa cũ không đổi.',
  })
  updateAluminumSystem(
    @Param('system', new ParseEnumPipe(AluminumSystem)) system: AluminumSystem,
    @Body() dto: UpdateAluminumSystemDto,
    @CurrentUser() user: User,
  ) {
    return this.service.updateAluminumSystem(system, dto, user.id)
  }

  @Get('glass-types')
  @Roles(UserRole.SHOP_OWNER, UserRole.SURVEYOR)
  @ApiOperation({ summary: 'Danh sách loại kính và giá theo m² kính' })
  listGlassTypes(@CurrentUser() user: User) {
    return this.service.listGlassTypes(user.role === UserRole.SHOP_OWNER)
  }

  @Patch('glass-types/:glassType')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Cập nhật giá loại kính',
    description: 'Giá mới chỉ áp dụng cho bộ cửa tạo mới sau đó; giá snapshot trên cửa cũ không đổi.',
  })
  updateGlassType(
    @Param('glassType', new ParseEnumPipe(GlassType)) glassType: GlassType,
    @Body() dto: UpdateGlassTypeDto,
    @CurrentUser() user: User,
  ) {
    return this.service.updateGlassType(glassType, dto, user.id)
  }
}
