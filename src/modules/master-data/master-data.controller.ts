import { Controller, Get, Post, Patch, Delete, Body, Param, Query, UseGuards } from '@nestjs/common'
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger'
import { MasterDataService } from './master-data.service'
import { CreateProfileDto, UpdateProfileDto, QueryProfilesDto } from './dto/profile.dto'
import { CreateHardwareDto, UpdateHardwareDto, QueryHardwaresDto } from './dto/hardware.dto'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { Roles } from '../../common/decorators/roles.decorator'
import { UserRole } from '@prisma/client'

@ApiTags('2. Danh mục Gốc & Định mức (Master Data)')
@Controller('master-data')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class MasterDataController {
  constructor(private readonly masterDataService: MasterDataService) {}

  // -------------------------------------------------------------------------
  // APIS THANH NHÔM PROFILE
  // -------------------------------------------------------------------------

  @Post('profiles')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Thêm mới profile thanh nhôm',
    description: 'Khai báo mã cây nhôm, hệ nhôm, quy cách chiều dài chuẩn (6m), trọng lượng và đơn giá nhập.',
  })
  @ApiResponse({ status: 201, description: 'Tạo profile thanh nhôm thành công' })
  async createProfile(@Body() dto: CreateProfileDto) {
    return this.masterDataService.createProfile(dto)
  }

  @Get('profiles')
  @ApiOperation({
    summary: 'Lấy danh sách các profile thanh nhôm',
    description: 'Dành cho thợ đo, thợ xưởng tra cứu mã cây nhôm khi bóc tách cửa hoặc chạy thuật toán cắt.',
  })
  @ApiResponse({ status: 200, description: 'Lấy danh sách thành công' })
  async getProfiles(@Query() query: QueryProfilesDto) {
    return this.masterDataService.getProfiles(query)
  }

  @Get('profiles/:id')
  @ApiOperation({ summary: 'Xem chi tiết một thanh nhôm profile' })
  @ApiResponse({ status: 200, description: 'Lấy thông tin thành công' })
  async getProfileById(@Param('id') id: string) {
    return this.masterDataService.getProfileById(id)
  }

  @Patch('profiles/:id')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({ summary: '[CHỦ XƯỞNG] Cập nhật thông số hoặc giá nhập thanh nhôm' })
  @ApiResponse({ status: 200, description: 'Cập nhật thành công' })
  async updateProfile(@Param('id') id: string, @Body() dto: UpdateProfileDto) {
    return this.masterDataService.updateProfile(id, dto)
  }

  @Delete('profiles/:id')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({ summary: '[CHỦ XƯỞNG] Xóa mã thanh nhôm khỏi danh mục' })
  @ApiResponse({ status: 200, description: 'Xóa thành công' })
  async deleteProfile(@Param('id') id: string) {
    return this.masterDataService.deleteProfile(id)
  }

  // -------------------------------------------------------------------------
  // APIS PHỤ KIỆN & VẬT TƯ TIÊU HAO
  // -------------------------------------------------------------------------

  @Post('hardwares')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Thêm mới phụ kiện hoặc vật tư tiêu hao',
    description: 'Khai báo bản lề, khóa, ke ép góc, gioăng cao su, keo silicone kèm giá vốn và giá bán.',
  })
  @ApiResponse({ status: 201, description: 'Thêm mới vật tư thành công' })
  async createHardware(@Body() dto: CreateHardwareDto) {
    return this.masterDataService.createHardware(dto)
  }

  @Get('hardwares')
  @ApiOperation({
    summary: 'Lấy danh sách phụ kiện & vật tư tiêu hao',
    description: 'Dành cho thợ bóc tách vật tư và xuất kho lắp đặt.',
  })
  @ApiResponse({ status: 200, description: 'Lấy danh sách thành công' })
  async getHardwares(@Query() query: QueryHardwaresDto) {
    return this.masterDataService.getHardwares(query)
  }

  @Get('hardwares/:id')
  @ApiOperation({ summary: 'Xem chi tiết phụ kiện/vật tư' })
  @ApiResponse({ status: 200, description: 'Lấy thông tin thành công' })
  async getHardwareById(@Param('id') id: string) {
    return this.masterDataService.getHardwareById(id)
  }

  @Patch('hardwares/:id')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({ summary: '[CHỦ XƯỞNG] Điều chỉnh giá vốn hoặc giá bán phụ kiện' })
  @ApiResponse({ status: 200, description: 'Cập nhật thành công' })
  async updateHardware(@Param('id') id: string, @Body() dto: UpdateHardwareDto) {
    return this.masterDataService.updateHardware(id, dto)
  }

  @Delete('hardwares/:id')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({ summary: '[CHỦ XƯỞNG] Xóa phụ kiện/vật tư khỏi danh mục' })
  @ApiResponse({ status: 200, description: 'Xóa thành công' })
  async deleteHardware(@Param('id') id: string) {
    return this.masterDataService.deleteHardware(id)
  }
}
