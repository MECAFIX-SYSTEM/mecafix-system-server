import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger'
import { User, UserRole } from '@prisma/client'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { Roles } from '../../common/decorators/roles.decorator'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { AluminumProfilesService } from './aluminum-profiles.service'
import { CreateAluminumProfileDto } from './dto/create-aluminum-profile.dto'
import { UpdateAluminumProfileDto } from './dto/update-aluminum-profile.dto'
import { FilterAluminumProfileDto } from './dto/filter-aluminum-profile.dto'

@ApiTags('Master Data: Cây Nhôm Xưởng Hay Dùng (Aluminum Profiles)')
@Controller('aluminum-profiles')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class AluminumProfilesController {
  constructor(private readonly service: AluminumProfilesService) {}

  @Post()
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Thêm loại cây nhôm xưởng hay dùng',
    description: `
### Ý nghĩa
Mỗi bản ghi cho biết: với **hệ nhôm + loại cửa + vai trò (khung/cánh) + hướng mở** thì dùng cây nào, và 1 bộ cần bao nhiêu thanh đứng/ngang. Bước tối ưu cắt sẽ tra bảng này.

### Ràng buộc
- \`profileCode\` duy nhất, tự viết hoa.
- \`system = OTHER_SYSTEM\` bắt buộc có \`customSystemName\` và \`standardLengthMm\`.
- \`XINGFA_65\` không truyền \`standardLengthMm\` thì mặc định 5800 mm.
- \`FIXED_WINDOW\` không được có \`role = SASH\`.
    `,
  })
  @ApiResponse({ status: 201, description: 'Tạo thành công' })
  create(@Body() dto: CreateAluminumProfileDto, @CurrentUser() user: User) {
    return this.service.create(dto, user.id)
  }

  @Get()
  @ApiOperation({
    summary: 'Danh sách cây nhôm (lọc theo hệ nhôm, loại cửa, vai trò, hướng mở, từ khóa)',
  })
  @ApiResponse({ status: 200, description: 'Lấy danh sách thành công' })
  findAll(@Query() filter: FilterAluminumProfileDto) {
    return this.service.findAll(filter)
  }

  @Get(':id')
  @ApiOperation({ summary: 'Xem chi tiết 1 loại cây nhôm' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.findOne(id)
  }

  @Patch(':id')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({ summary: '[CHỦ XƯỞNG] Cập nhật loại cây nhôm' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAluminumProfileDto, @CurrentUser() user: User) {
    return this.service.update(id, dto, user.id)
  }

  @Delete(':id')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Xóa loại cây nhôm',
    description: 'Bị chặn (409) nếu đã có chi tiết cắt hoặc sơ đồ cắt sử dụng loại cây này.',
  })
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    return this.service.remove(id, user.id)
  }
}
