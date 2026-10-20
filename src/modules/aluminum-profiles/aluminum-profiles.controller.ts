import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger'
import { User, UserRole } from '@prisma/client'
import { AluminumProfilesService } from './aluminum-profiles.service'
import { CreateAluminumProfileDto } from './dto/create-aluminum-profile.dto'
import { UpdateAluminumProfileDto } from './dto/update-aluminum-profile.dto'
import { FilterAluminumProfileDto } from './dto/filter-aluminum-profile.dto'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { Roles } from '../../common/decorators/roles.decorator'
import { CurrentUser } from '../../common/decorators/current-user.decorator'

@ApiTags('Master Data: Cây Nhôm Xưởng Hay Dùng (Aluminum Profiles)')
@Controller('aluminum-profiles')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class AluminumProfilesController {
  constructor(private readonly aluminumProfilesService: AluminumProfilesService) {}

  @Post()
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Thêm loại cây nhôm xưởng hay dùng',
    description: `
### Ý nghĩa
Mỗi bản ghi cho biết: với **hệ nhôm + loại cửa + vai trò (khung/cánh) + hướng mở** thì dùng cây nào, và 1 bộ cần bao nhiêu thanh.

### Ràng buộc
- \`profileCode\` duy nhất, tự viết hoa.
- \`system = OTHER_SYSTEM\` bắt buộc có \`customSystemName\` và \`standardLengthMm\`.
- \`XINGFA_65\` không truyền \`standardLengthMm\` thì mặc định 5800 mm.
- \`FIXED_WINDOW\` không được có \`role = SASH\`.

### Số thanh cho 1 bộ (hệ thống tự tính, KHÔNG cần truyền)
- Khung bao cửa đi (\`CASEMENT_DOOR\` + \`FRAME\`): **2 thanh đứng + 1 thanh ngang**.
- Các loại còn lại: **2 thanh đứng + 2 thanh ngang**.
    `,
  })
  @ApiBody({
    type: CreateAluminumProfileDto,
    examples: {
      'Cánh cửa đi mở trong (Xingfa 65)': {
        value: {
          profileCode: 'C3303',
          profileName: 'Cánh cửa đi mở trong',
          system: 'XINGFA_65',
          doorType: 'CASEMENT_DOOR',
          role: 'SASH',
          supportedSwing: 'IN',
        },
      },
      'Khung bao cửa đi (tự ra 2 đứng + 1 ngang)': {
        value: {
          profileCode: 'C3328',
          profileName: 'Khung bao cửa đi',
          system: 'XINGFA_65',
          doorType: 'CASEMENT_DOOR',
          role: 'FRAME',
          supportedSwing: 'NONE',
        },
      },
      'Hệ nhôm khác (OTHER_SYSTEM)': {
        value: {
          profileCode: 'X100-01',
          profileName: 'Cánh cửa đi mở ngoài',
          system: 'OTHER_SYSTEM',
          customSystemName: 'Xingfa 100 Biệt Thự',
          standardLengthMm: 6000,
          doorType: 'CASEMENT_DOOR',
          role: 'SASH',
          supportedSwing: 'OUT',
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Thêm loại cây nhôm thành công' })
  @ApiResponse({ status: 400, description: 'Dữ liệu không hợp lệ (thiếu customSystemName, FIXED_WINDOW + SASH...)' })
  @ApiResponse({ status: 409, description: 'Mã cây nhôm đã tồn tại' })
  async create(@Body() dto: CreateAluminumProfileDto, @CurrentUser() user: User) {
    return this.aluminumProfilesService.create(dto, user.id)
  }

  @Get()
  @ApiOperation({
    summary: 'Danh sách loại cây nhôm',
    description:
      'Hỗ trợ lọc theo hệ nhôm, loại cửa, vai trò (FRAME/SASH), hướng mở và tìm theo mã hoặc tên cây (`keyword`). Mỗi bản ghi trả kèm `verticalQty` / `horizontalQty` do hệ thống tự tính.',
  })
  @ApiResponse({ status: 200, description: 'Lấy danh sách thành công' })
  async findAll(@Query() filter: FilterAluminumProfileDto) {
    return this.aluminumProfilesService.findAll(filter)
  }

  @Get(':id')
  @ApiOperation({ summary: 'Xem chi tiết 1 loại cây nhôm theo ID' })
  @ApiResponse({ status: 200, description: 'Lấy thông tin thành công' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy loại cây nhôm' })
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.aluminumProfilesService.findOne(id)
  }

  @Patch(':id')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Cập nhật loại cây nhôm',
    description: `
Chỉ gửi các trường cần đổi. Các ràng buộc được kiểm tra lại trên bộ giá trị sau khi gộp với dữ liệu hiện có.

**Số thanh tự động tính lại:** \`verticalQty\` / \`horizontalQty\` không nhận từ client. Khi đổi \`doorType\` hoặc \`role\`, hệ thống tính lại theo quy tắc:
- Khung bao cửa đi (\`CASEMENT_DOOR\` + \`FRAME\`): 2 đứng + 1 ngang.
- Các loại còn lại: 2 đứng + 2 ngang.
    `,
  })
  @ApiBody({
    type: UpdateAluminumProfileDto,
    examples: {
      'Đổi tên cây': {
        value: { profileName: 'Cánh cửa đi mở trong hệ 65' },
      },
      'Đổi thành khung bao (số thanh tự tính lại 2 đứng + 1 ngang)': {
        value: { role: 'FRAME', supportedSwing: 'NONE' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Cập nhật thành công' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy loại cây nhôm' })
  @ApiResponse({ status: 409, description: 'Mã cây nhôm đã được sử dụng' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAluminumProfileDto,
    @CurrentUser() user: User,
  ) {
    return this.aluminumProfilesService.update(id, dto, user.id)
  }

  @Delete(':id')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Xóa loại cây nhôm',
    description: 'Không xóa được nếu loại cây này đã được dùng trong chi tiết cắt hoặc sơ đồ cắt nhôm.',
  })
  @ApiResponse({ status: 200, description: 'Xóa thành công' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy loại cây nhôm' })
  @ApiResponse({ status: 409, description: 'Loại cây đã được dùng, không thể xóa' })
  async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    return this.aluminumProfilesService.remove(id, user.id)
  }
}
