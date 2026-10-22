import { Controller, Get, Post, Patch, Delete, Body, Param, Query, UseGuards } from '@nestjs/common'
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger'
import { DoorVariantsService } from './door-variants.service'
import { CreateDoorVariantDto } from './dto/create-door-variant.dto'
import { UpdateDoorVariantDto } from './dto/update-door-variant.dto'
import { FilterDoorVariantDto } from './dto/filter-door-variant.dto'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { Roles } from '../../common/decorators/roles.decorator'
import { UserRole } from '@prisma/client'
import { DoorVariantResponseDto } from './dto/door-variant-response.dto'

@ApiTags('Master Data: Quy Tắc & Biến Thể Cửa (Door Variants)')
@Controller('door-variants')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class DoorVariantsController {
  constructor(private readonly doorVariantsService: DoorVariantsService) {}

  @Post()
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Tạo mới một quy tắc biến thể cửa',
    description: `
### QUY TẮC RÀNG BUỘC KHI TẠO BIẾN THỂ:
1. **Đã bỏ trường \`doorType\` ở cấp root**: Toàn bộ chủng loại cửa được xác định tường minh qua mảng \`components\`.
2. **Khi \`requiresMullionDimension: true\` (Cửa chia đố)**:
   - Bắt buộc phải truyền mảng \`components\`.
   - Phải có **ít nhất 2 object con** đại diện cho các khoang (VD: TOP + BOTTOM hoặc LEFT + RIGHT, trừ trường hợp vách lưới GRID).
3. **Khi \`requiresMullionDimension: false\` (Cửa đơn)**:
   - Không cần truyền \`components\` (hệ thống tự động sinh 1 khoang \`SINGLE\`) hoặc truyền đúng 1 object \`SINGLE\`.
    `,
  })
  @ApiResponse({ status: 201, description: 'Tạo quy tắc thành công' })
  async create(@Body() dto: CreateDoorVariantDto) {
    return this.doorVariantsService.create(dto)
  }

  @Get()
  @ApiOperation({
    summary: 'Lấy danh sách các quy tắc biến thể cửa',
    description: 'Hỗ trợ lọc theo loại cửa (FIXED_WINDOW, CASEMENT_WINDOW, CASEMENT_DOOR) và trạng thái isActive.',
  })
  @ApiResponse({ status: 200, type: [DoorVariantResponseDto] })
  async findAll(@Query() filter: FilterDoorVariantDto) {
    return this.doorVariantsService.findAll(filter)
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Xem chi tiết 1 quy tắc theo ID',
  })
  @ApiResponse({ status: 200, type: DoorVariantResponseDto })
  async findOne(@Param('id') id: string) {
    return this.doorVariantsService.findOne(id)
  }

  @Get('by-key/:variantKey')
  @ApiOperation({
    summary: 'Xem chi tiết 1 quy tắc theo Variant Key (VD: DOOR_2P_OUT)',
  })
  @ApiResponse({ status: 200, description: 'Lấy thông tin thành công' })
  async findByKey(@Param('variantKey') variantKey: string) {
    return this.doorVariantsService.findByKey(variantKey)
  }

  @Patch(':id')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Cập nhật thông tin quy tắc biến thể',
    description: 'Cho phép chỉnh sửa tên, mô tả rule đo, yêu cầu đo đố hoặc bật/tắt isActive.',
  })
  @ApiResponse({ status: 200, description: 'Cập nhật thành công' })
  async update(@Param('id') id: string, @Body() dto: UpdateDoorVariantDto) {
    return this.doorVariantsService.update(id, dto)
  }

  @Delete(':id')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Xóa quy tắc biến thể',
    description:
      'Chỉ xóa cứng khi không có bộ cửa nào trong bất kỳ project nào đang được gán quy tắc biến thể này. Nếu còn bộ cửa tham chiếu, API trả 409 Conflict và không xóa hoặc vô hiệu hóa quy tắc.',
  })
  @ApiResponse({ status: 200, description: 'Xóa quy tắc biến thể thành công' })
  @ApiResponse({
    status: 409,
    description: 'Không thể xóa vì còn bộ cửa trong project đang sử dụng quy tắc này',
    schema: {
      example: {
        statusCode: 409,
        message: "Không thể xóa quy tắc biến thể 'DOOR_2P_OUT' vì đang được gán cho 2 bộ cửa trong project.",
        error: 'Conflict',
      },
    },
  })
  @ApiResponse({ status: 404, description: 'Không tìm thấy quy tắc biến thể' })
  async remove(@Param('id') id: string) {
    return this.doorVariantsService.remove(id)
  }
}
