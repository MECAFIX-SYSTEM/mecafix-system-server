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
import { User, UserRole } from '@prisma/client'

@ApiTags('1. Luồng 1: Khảo Sát, Bóc Tách Kỹ Thuật & Sinh Báo Giá')
@Controller('doors')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class DoorsController {
  constructor(private readonly doorsService: DoorsService) {}

  @Post()
  @Roles(UserRole.SURVEYOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[THỢ ĐO / CHỦ XƯỞNG] Nhập kích thước & Bóc tách phôi tự động',
    description: `
### HƯỚNG DẪN SỬ DỤNG:
1. **TRƯỜNG HỢP 1 (MẶC ĐỊNH - KHUNG BAO 65 / XINGFA 55):**
   - Chỉ cần chọn \`system: "XINGFA_55"\`.
   - **KHÔNG CẦN TRUYỀN** trường \`customDeductions\`.
   - Hệ thống tự động áp dụng công thức chuẩn:
     * Cửa đi 1 cánh: Cánh ngang = W - 80 | Cánh cao = H - 45 | Kính = (W-225) x (H-190)
     * Cửa đi 2 cánh: Cánh ngang = (W - 86)/2 | Cánh cao = H - 50 | Kính = ((W-86)/2 - 145) x (H-195)
     * Cửa sổ 1 cánh: Cánh ngang = W - 48 | Cánh cao = H - 48 | Kính = (W-178) x (H-178)
     * Cửa sổ 2 cánh: Cánh ngang = (W - 54)/2 | Cánh cao = H - 48 | Kính = ((W-54)/2 - 130) x (H-178)
     * Kính Fix: Kính = (W - 72) x (H - 72)

2. **TRƯỜNG HỢP 2 (HỆ NHÔM KHÁC / TÙY BIẾN):**
   - Chọn \`system: "OTHER_SYSTEM"\` (hoặc hệ khác).
   - **BẮT BUỘC PHẢI TRUYỀN** trường \`customDeductions\` kèm các số đo trừ hèm tương ứng.
    `,
  })
  @ApiBody({
    type: CreateDoorDto,
    examples: {
      '1. Mặc định Khung bao 65 (Gọn gàng nhất)': {
        value: {
          projectId: 'id-cua-project',
          code: 'D1',
          doorType: 'CASEMENT_DOOR',
          numPanels: 1,
          system: 'XINGFA_55',
          rawWidth: 900,
          rawHeight: 2200,
          quantity: 1,
          glassType: 'TEMPERED_8MM',
          wallNotes: 'Tường phẳng, chuẩn cốt',
        },
      },
      '2. Hệ nhôm khác (Bắt buộc kèm customDeductions)': {
        value: {
          projectId: 'id-cua-project',
          code: 'D-CUSTOM',
          doorType: 'CASEMENT_DOOR',
          numPanels: 1,
          system: 'OTHER_SYSTEM',
          rawWidth: 900,
          rawHeight: 2200,
          quantity: 1,
          glassType: 'TEMPERED_8MM',
          customDeductions: {
            doorWidthDeduction: 90,
            doorHeightDeduction: 50,
            glassWidthDeduction: 150,
            glassHeightDeduction: 150,
          },
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Bóc tách cửa và phôi cắt thành công' })
  async create(@Body() dto: CreateDoorDto, @CurrentUser() user: User) {
    return this.doorsService.create(dto, user.id)
  }

  @Get('by-project/:projectId')
  @ApiOperation({
    summary: 'Lấy toàn bộ danh sách cửa của một công trình',
    description: 'Hiển thị danh sách các bộ cửa kèm toàn bộ chi tiết phôi cắt nhôm và kích thước kính lý thuyết.',
  })
  @ApiResponse({ status: 200, description: 'Lấy danh sách thành công' })
  async findByProject(@Param('projectId') projectId: string) {
    return this.doorsService.findByProject(projectId)
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Xem chi tiết 1 bộ cửa & bảng phôi nhôm cần cắt',
    description: 'Chi tiết từng thanh nhôm: độ dài (mm), góc cắt (45°/90°), số lượng.',
  })
  @ApiResponse({ status: 200, description: 'Lấy thông tin thành công' })
  async findOne(@Param('id') id: string) {
    return this.doorsService.findOne(id)
  }

  @Patch(':id')
  @Roles(UserRole.SURVEYOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[THỢ ĐO / CHỦ XƯỞNG] Chỉnh sửa số đo cửa',
    description: 'Khi đổi số đo W, H, hệ thống tự động bóc tách và tính toán lại toàn bộ danh sách phôi cắt.',
  })
  @ApiResponse({ status: 200, description: 'Cập nhật thành công' })
  async update(@Param('id') id: string, @Body() dto: UpdateDoorDto, @CurrentUser() user: User) {
    return this.doorsService.update(id, dto, user.id)
  }

  @Patch(':id/verify-glass')
  @Roles(UserRole.WORKSHOP_FABRICATOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[THỢ XƯỞNG / CHỦ XƯỞNG] Chốt chặn lọt lòng kính thực tế',
    description:
      'Sau khi ép khung nhôm xong, thợ xưởng dùng thước cuộn đo thực tế và nhập lên hệ thống để chốt kính chính xác 100%.',
  })
  @ApiResponse({ status: 200, description: 'Xác nhận kích thước kính thành công' })
  async verifyGlass(@Param('id') id: string, @Body() dto: VerifyGlassDto, @CurrentUser() user: User) {
    return this.doorsService.verifyGlass(id, dto, user.id)
  }

  @Delete(':id')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Xóa bộ cửa',
    description: 'Chỉ cho phép xóa khi công trình chưa được duyệt sản xuất.',
  })
  @ApiResponse({ status: 200, description: 'Xóa thành công' })
  async remove(@Param('id') id: string, @CurrentUser() user: User) {
    return this.doorsService.remove(id, user.id)
  }
}
