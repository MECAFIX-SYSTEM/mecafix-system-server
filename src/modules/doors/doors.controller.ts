import { Controller, Get, Post, Patch, Delete, Body, Param, UseGuards } from '@nestjs/common'
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiBody } from '@nestjs/swagger'
import { DoorsService } from './doors.service'
import { CreateDoorDto } from './dto/create-door.dto'
import { UpdateDoorDto } from './dto/update-door.dto'
import { VerifyGlassDto } from './dto/verify-glass.dto'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { Roles } from '../../common/decorators/roles.decorator'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { User, UserRole, DoorType, AluminumSystem, GlassType, OpeningDirection } from '@prisma/client'

@ApiTags('1. Luồng 1: Khảo Sát, Bóc Tách Kỹ Thuật & Sinh Báo Giá')
@Controller('doors')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class DoorsController {
  constructor(private readonly doorsService: DoorsService) {}

  @Post()
  @Roles(UserRole.SURVEYOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[THỢ ĐO / CHỦ XƯỞNG] Nhập thông số cửa -> Tự bóc phôi & Tính tiền',
    description: `
### HƯỚNG DẪN 2 HỆ NHÔM DUY NHẤT CỦA XƯỞNG:
1. **HỆ XINGFA_65 (Mặc định chuẩn của xưởng):**
   - Áp dụng công thức Khung Bao 65 tự động.
   - Giá tiền tự động tính: Diện tích $m^2 \\times 2.500.000$ VNĐ.
   - **KHÔNG CẦN TRUYỀN** \`customDeductions\` và \`customUnitPrice\`.

2. **HỆ XINGFA_100:**
   - **BẮT BUỘC TRUYỀN** \`customDeductions\` (số trừ cánh ngang, cánh cao, trừ kính).
   - **BẮT BUỘC TRUYỀN** \`customUnitPrice\` (đơn giá tiền theo $m^2$).
    `,
  })
  @ApiBody({
    type: CreateDoorDto,
    examples: {
      '1. XINGFA_65 (Khung bao 65 - Mặc định giá 2.5tr/m2)': {
        value: {
          projectId: 'id-cua-project',
          code: 'D1',
          doorType: DoorType.CASEMENT_DOOR,
          openingDirection: OpeningDirection.LEFT,
          numPanels: 1,
          system: AluminumSystem.XINGFA_65,
          rawWidth: 900,
          rawHeight: 2200,
          quantity: 1,
          glassType: GlassType.TEMPERED_8MM,
          wallNotes: 'Cửa mở trái ra ban công',
        },
      },
      '2. XINGFA_100 (Bắt buộc truyền hèm & đơn giá riêng)': {
        value: {
          projectId: 'id-cua-project',
          code: 'D-XF100',
          doorType: DoorType.CASEMENT_DOOR,
          openingDirection: OpeningDirection.RIGHT,
          numPanels: 1,
          system: AluminumSystem.XINGFA_100,
          rawWidth: 1000,
          rawHeight: 2400,
          quantity: 1,
          glassType: GlassType.TEMPERED_10MM,
          customUnitPrice: 3200000,
          customDeductions: {
            doorWidthDeduction: 90,
            doorHeightDeduction: 55,
            glassWidthDeduction: 155,
            glassHeightDeduction: 155,
          },
          wallNotes: 'Hệ nhôm Xingfa 100 biệt thự',
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Bóc tách cửa và tính tiền thành công' })
  async create(@Body() dto: CreateDoorDto, @CurrentUser() user: User) {
    return this.doorsService.create(dto, user.id)
  }

  @Get('by-project/:projectId')
  @ApiOperation({
    summary: 'Lấy toàn bộ danh sách cửa của một công trình',
    description: 'Hiển thị danh sách cửa kèm hướng mở, hệ nhôm, diện tích m2, giá tiền và bảng phôi nhôm.',
  })
  @ApiResponse({ status: 200, description: 'Lấy danh sách thành công' })
  async findByProject(@Param('projectId') projectId: string) {
    return this.doorsService.findByProject(projectId)
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Xem chi tiết 1 bộ cửa, giá tiền & bảng phôi nhôm cần cắt',
  })
  @ApiResponse({ status: 200, description: 'Lấy thông tin thành công' })
  async findOne(@Param('id') id: string) {
    return this.doorsService.findOne(id)
  }

  @Patch(':id')
  @Roles(UserRole.SURVEYOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[THỢ ĐO / CHỦ XƯỞNG] Chỉnh sửa số đo cửa hoặc hướng mở',
    description: 'Khi đổi số đo W, H hoặc số lượng, hệ thống tự tính lại phôi cắt và cập nhật lại giá tiền.',
  })
  @ApiResponse({ status: 200, description: 'Cập nhật thành công' })
  async update(@Param('id') id: string, @Body() dto: UpdateDoorDto, @CurrentUser() user: User) {
    return this.doorsService.update(id, dto, user.id)
  }

  @Patch(':id/verify-glass')
  @Roles(UserRole.WORKSHOP_FABRICATOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[THỢ XƯỞNG / CHỦ XƯỞNG] Chốt chặn lọt lòng kính thực tế',
    description: 'Đo lọt lòng thực tế sau khi ép khung để chốt kích thước kính chính xác 100%.',
  })
  @ApiResponse({ status: 200, description: 'Xác nhận kích thước kính thành công' })
  async verifyGlass(@Param('id') id: string, @Body() dto: VerifyGlassDto, @CurrentUser() user: User) {
    return this.doorsService.verifyGlass(id, dto, user.id)
  }

  @Delete(':id')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Xóa bộ cửa (Tự động trừ lại tiền & diện tích công trình)',
  })
  @ApiResponse({ status: 200, description: 'Xóa thành công' })
  async remove(@Param('id') id: string, @CurrentUser() user: User) {
    return this.doorsService.remove(id, user.id)
  }
}
