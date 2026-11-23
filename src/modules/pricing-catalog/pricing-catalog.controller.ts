import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common'
import { User, UserRole } from '@prisma/client'
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { Roles } from '../../common/decorators/roles.decorator'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { UpdateAluminumSystemDto } from './dto/update-aluminum-system.dto'
import { UpdateGlassTypeDto } from './dto/update-glass-type.dto'
import { CreateAluminumSystemDto } from './dto/create-aluminum-system.dto'
import { CreateGlassTypeDto } from './dto/create-glass-type.dto'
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

  @Post('aluminum-systems')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Thêm hệ nhôm và công thức tính',
    description: 'Tạo mã hệ nhôm mới, giá khung, kính mặc định và công thức; mã mới dùng được khi tạo cửa.',
  })
  @ApiBody({ type: CreateAluminumSystemDto })
  createAluminumSystem(@Body() dto: CreateAluminumSystemDto, @CurrentUser() user: User) {
    return this.service.createAluminumSystem(dto, user.id)
  }

  @Patch('aluminum-systems/:system')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Cập nhật công thức và giá khung hệ nhôm',
    description: 'Việc cập nhật catalog chỉ áp dụng cho bộ cửa tạo mới sau đó; giá đã snapshot trên cửa cũ không đổi.',
  })
  updateAluminumSystem(
    @Param('system') system: string,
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

  @Post('glass-types')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({ summary: '[CHỦ XƯỞNG] Thêm loại kính và giá theo m²' })
  @ApiBody({ type: CreateGlassTypeDto })
  createGlassType(@Body() dto: CreateGlassTypeDto, @CurrentUser() user: User) {
    return this.service.createGlassType(dto, user.id)
  }

  @Patch('glass-types/:glassType')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Cập nhật giá loại kính',
    description: 'Giá mới chỉ áp dụng cho bộ cửa tạo mới sau đó; giá snapshot trên cửa cũ không đổi.',
  })
  updateGlassType(@Param('glassType') glassType: string, @Body() dto: UpdateGlassTypeDto, @CurrentUser() user: User) {
    return this.service.updateGlassType(glassType, dto, user.id)
  }
}
