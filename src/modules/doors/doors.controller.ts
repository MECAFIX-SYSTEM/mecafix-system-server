/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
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

@ApiTags('Luồng 1.2: Khảo Sát, Bóc Tách Kỹ Thuật & Sinh Báo Giá')
@Controller('doors')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class DoorsController {
  constructor(private readonly doorsService: DoorsService) {}

  @Post()
  @Roles(UserRole.SURVEYOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[THỢ ĐO / CHỦ XƯỞNG] Nhập thông số cửa (Hướng mở, Phủ bì) -> Tự bóc phôi & Tính tiền',
    description: `
### HƯỚNG DẪN NGHIỆP VỤ BƯỚC 2:
1. **Hướng mở cửa (\`openingDirection\`):**
   - \`FIXED\`: Không mở được (vách chết, kính fix)
   - \`LEFT\`: Mở bên trái
   - \`RIGHT\`: Mở bên phải
   - \`UP\`: Đẩy lên (cửa sổ mở hất)

2. **Cách tính giá tự động:**
   - Đổi $W$ và $H$ (mm) ra mét: $W/1000$ và $H/1000$
   - Diện tích $m^2 = W_{\\text{mét}} \\times H_{\\text{mét}}$
   - Thành tiền $= \\text{Diện tích } m^2 \\times 2.500.000 \\text{ VNĐ} \\times \\text{Số lượng}$
   - Tự động cộng dồn vào \`totalAreaM2\` và \`totalQuoted\` của công trình, đồng thời tự động chuyển trạng thái công trình sang \`QUOTED\`!

3. **Công thức bóc tách Khung Bao 65:**
   - Mặc định chọn \`system: "XINGFA_55"\` sẽ tự động trừ hèm và tính phôi nhôm + kính lý thuyết chuẩn theo xưởng.
   - Nếu làm nhôm khác, bắt buộc nhập \`customDeductions\`.
    `,
  })
  @ApiBody({
    type: CreateDoorDto,
    examples: {
      '1. Cửa đi 1 cánh mở Trái (Mặc định Khung bao 65)': {
        value: {
          projectId: 'id-cua-project',
          code: 'D1',
          doorType: DoorType.CASEMENT_DOOR,
          openingDirection: OpeningDirection.LEFT,
          numPanels: 1,
          system: AluminumSystem.XINGFA_55,
          rawWidth: 900,
          rawHeight: 2200,
          quantity: 1,
          glassType: GlassType.TEMPERED_8MM,
          wallNotes: 'Cửa mở trái ra ban công, cốt sàn hoàn thiện +0.00',
        },
      },
      '2. Cửa sổ mở Hất / Đẩy lên (UP)': {
        value: {
          projectId: 'id-cua-project',
          code: 'W1',
          doorType: DoorType.CASEMENT_WINDOW,
          openingDirection: OpeningDirection.UP,
          numPanels: 1,
          system: AluminumSystem.XINGFA_55,
          rawWidth: 600,
          rawHeight: 1200,
          quantity: 1,
          glassType: GlassType.TEMPERED_8MM,
          wallNotes: 'Cửa sổ wc đẩy lên',
        },
      },
      '3. Vách kính cố định Fix (Không mở được - FIXED)': {
        value: {
          projectId: 'id-cua-project',
          code: 'FIX1',
          doorType: DoorType.FIXED_WINDOW,
          openingDirection: OpeningDirection.FIXED,
          numPanels: 0,
          system: AluminumSystem.XINGFA_55,
          rawWidth: 1500,
          rawHeight: 2400,
          quantity: 1,
          glassType: GlassType.TEMPERED_8MM,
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
    description: 'Hiển thị danh sách cửa kèm hướng mở, diện tích m2, giá tiền và bảng phôi nhôm.',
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
