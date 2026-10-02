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
import { User, UserRole, DoorType, OpeningDirection } from '@prisma/client'
import { PresetDoorsDto } from './dto/preset-doors.dto'

@ApiTags('1. Luồng 1: Khảo Sát, Bóc Tách Kỹ Thuật & Sinh Báo Giá')
@Controller('doors')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class DoorsController {
  constructor(private readonly doorsService: DoorsService) {}

  @Post()
  @Roles(UserRole.SURVEYOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[THỢ ĐO / CHỦ XƯỞNG] Nhập kích thước cửa -> Tự động bóc phôi & Tính tiền',
    description: `
### HƯỚNG DẪN DÀNH CHO THỢ ĐO:
- Thợ chỉ cần chọn: Ký hiệu (\`code\`), Loại cửa (\`doorType\`), Hướng mở (\`openingDirection\`), Số cánh và kích thước $W \\times H$.
- Toàn bộ công thức trừ hèm, loại kính và đơn giá theo $m^2$ đã được lưu sẵn trong công trình từ lúc Chủ xưởng phân công.
- Máy tự động tính diện tích, thành tiền và cộng dồn vào Báo giá công trình!
    `,
  })
  @ApiBody({
    type: CreateDoorDto,
    examples: {
      '1. Cửa đi mở Trái (D1)': {
        value: {
          projectId: 'id-cua-project',
          code: 'D1',
          doorType: DoorType.CASEMENT_DOOR,
          openingDirection: OpeningDirection.LEFT,
          numPanels: 1,
          rawWidth: 900,
          rawHeight: 2200,
          quantity: 1,
          wallNotes: 'Cửa mở trái ra ban công, nền hoàn thiện +0.00',
        },
      },
      '2. Cửa sổ mở Hất (W1)': {
        value: {
          projectId: 'id-cua-project',
          code: 'W1',
          doorType: DoorType.CASEMENT_WINDOW,
          openingDirection: OpeningDirection.UP,
          numPanels: 1,
          rawWidth: 600,
          rawHeight: 1200,
          quantity: 1,
          wallNotes: 'Cửa sổ mở hất wc',
        },
      },
      '3. Vách kính chết Fix (FIX1)': {
        value: {
          projectId: 'id-cua-project',
          code: 'FIX1',
          doorType: DoorType.FIXED_WINDOW,
          openingDirection: OpeningDirection.FIXED,
          numPanels: 0,
          rawWidth: 1500,
          rawHeight: 2400,
          quantity: 1,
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
    summary: '[THỢ ĐO / CHỦ XƯỞNG] Chỉnh sửa số đo cửa',
  })
  @ApiResponse({ status: 200, description: 'Cập nhật thành công' })
  async update(@Param('id') id: string, @Body() dto: UpdateDoorDto, @CurrentUser() user: User) {
    return this.doorsService.update(id, dto, user.id)
  }

  @Patch(':id/verify-glass')
  @Roles(UserRole.WORKSHOP_FABRICATOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[THỢ XƯỞNG / CHỦ XƯỞNG] Chốt chặn lọt lòng kính thực tế',
  })
  @ApiResponse({ status: 200, description: 'Xác nhận kích thước kính thành công' })
  async verifyGlass(@Param('id') id: string, @Body() dto: VerifyGlassDto, @CurrentUser() user: User) {
    return this.doorsService.verifyGlass(id, dto, user.id)
  }

  @Delete(':id')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Xóa bộ cửa (Tự động trừ tiền công trình)',
  })
  @ApiResponse({ status: 200, description: 'Xóa thành công' })
  async remove(@Param('id') id: string, @CurrentUser() user: User) {
    return this.doorsService.remove(id, user.id)
  }

  @Post('preset-doors/:projectId')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Khai báo tổng số lượng bộ cửa & gán biến thể cho từng bộ',
    description: `
### QUY TẮC RÀNG BUỘC:
- Trường \`totalDoors\` đại diện cho tổng số lượng bộ cửa của công trình.
- Mảng \`doors\` phải chứa **chính xác số lượng object bằng với \`totalDoors\`**.
- Mỗi object là 1 bộ cửa riêng biệt (không có trường \`quantity\`), bắt buộc phải có mã riêng (\`code\`) và biến thể quy tắc (\`variantKey\`).
    `,
  })
  @ApiBody({
    type: PresetDoorsDto,
    examples: {
      'Ví dụ: totalDoors = 3 tương ứng đúng 3 object bộ cửa': {
        value: {
          totalDoors: 3,
          doors: [
            {
              code: 'D1',
              doorType: DoorType.CASEMENT_DOOR,
              variantKey: 'DOOR_TRANSOM_FIX_2P', // Key mới
              wallNotes: 'Cửa chính phòng khách tầng 1',
            },
            {
              code: 'D2',
              doorType: DoorType.CASEMENT_DOOR,
              variantKey: 'DOOR_1P', // Key mới
              wallNotes: 'Cửa thông phòng ngủ 1',
            },
            {
              code: 'W1',
              doorType: DoorType.CASEMENT_WINDOW,
              variantKey: 'WIN_2P_SWING', // Key mới
              wallNotes: 'Cửa sổ ban công trước',
            },
          ],
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Khởi tạo danh sách bộ cửa thành công' })
  async presetDoors(@Param('projectId') projectId: string, @Body() dto: PresetDoorsDto, @CurrentUser() user: User) {
    return this.doorsService.presetDoors(projectId, dto, user.id)
  }

  @Get('survey-task/:projectId')
  @Roles(UserRole.SURVEYOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[THỢ ĐO] Xem danh sách các bộ cửa cần đo và quy tắc biến thể chi tiết',
    description:
      'Thợ đo gọi API này để xem công trình có bao nhiêu bộ cửa, mỗi bộ mang mã gì, hướng dẫn đo (instructions) ra sao.',
  })
  @ApiResponse({ status: 200, description: 'Lấy danh mục nhiệm vụ đo thành công' })
  async getSurveyTaskDetail(@Param('projectId') projectId: string, @CurrentUser() user: User) {
    return this.doorsService.getSurveyTaskDetail(projectId, user.id)
  }
}
