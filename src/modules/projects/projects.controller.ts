import { Controller, Get, Post, Patch, Delete, Body, Param, Query, UseGuards } from '@nestjs/common'
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiQuery, ApiBody } from '@nestjs/swagger'
import { ProjectsService } from './projects.service'
import { CreateProjectDto } from './dto/create-project.dto'
import { UpdateProjectDto } from './dto/update-project.dto'
import { AssignSurveyorDto } from './dto/assign-surveyor.dto'
import { UpdateProjectStatusDto } from './dto/update-project-status.dto'
import { UpdateProjectUnitPriceDto } from './dto/update-project-unit-price.dto'
import { AssignFabricatorDto } from './dto/assign-fabricator.dto'
import { AssignInstallersDto } from './dto/assign-installers.dto'
import { ProjectResponseDto } from './dto/project-response.dto'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { Roles } from '../../common/decorators/roles.decorator'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { ProjectStatus, User, UserRole } from '@prisma/client'

@ApiTags('Luồng 1.1: Khảo Sát, Bóc Tách Kỹ Thuật & Sinh Báo Giá')
@Controller('projects')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class ProjectsController {
  constructor(private readonly projectsService: ProjectsService) {}

  @Post()
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Khởi tạo hồ sơ công trình để khảo sát',
    description: 'Tạo mã công trình, địa chỉ, thông tin hiện trường. Trạng thái khởi đầu: SURVEYING.',
  })
  @ApiResponse({ status: 201, type: ProjectResponseDto })
  async create(@Body() dto: CreateProjectDto, @CurrentUser() user: User) {
    return this.projectsService.create(dto, user.id)
  }

  @Get()
  @ApiOperation({
    summary: 'Danh sách công trình đang theo dõi',
    description:
      'Tất cả các bộ phận đều có thể xem tiến độ. totalAreaM2 được tính từ kích thước đã đo của tất cả bộ cửa, tính theo từng component và nhân quantity; dùng cùng cách tính với GET /api/v1/projects/{id}.',
  })
  @ApiQuery({ name: 'status', enum: ProjectStatus, required: false })
  @ApiResponse({ status: 200, type: [ProjectResponseDto] })
  async findAll(@Query('status') status?: ProjectStatus) {
    return this.projectsService.findAll(status)
  }

  @Get('my-assigned')
  @Roles(UserRole.SURVEYOR, UserRole.WORKSHOP_FABRICATOR, UserRole.ON_SITE_INSTALLER)
  @ApiOperation({
    summary: '[NHÂN SỰ] Xem danh sách công trình được phân công cho mình',
    description:
      'SURVEYOR nhận dự án được giao qua assignedToId; WORKSHOP_FABRICATOR nhận dự án được giao qua assignedFabricatorId; ON_SITE_INSTALLER nhận các dự án có mình trong assignedInstallers. Response gồm thông tin project, số đo cửa hiện có, biến thể và nhân sự được giao.',
  })
  @ApiResponse({ status: 200, type: [ProjectResponseDto] })
  async findMyAssigned(@CurrentUser() user: User) {
    return this.projectsService.findMyAssignedProjects(user.id, user.role)
  }

  @Get('available-surveyors')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Danh sách thợ đo khả dụng để phân công khảo sát',
    description: 'Lấy danh sách các nhân sự có quyền SURVEYOR và tài khoản đang kích hoạt.',
  })
  @ApiResponse({ status: 200, description: 'Lấy danh sách thợ đo thành công' })
  async getAvailableSurveyors() {
    return this.projectsService.findAvailableSurveyors()
  }

  @Get(':id')
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Xem toàn bộ chi tiết công trình, số đo từng cửa và báo giá',
    description:
      'Trả thông tin khách hàng, thợ đo, thợ cắt và nhóm thợ lắp được phân công; thời gian tạo/cập nhật project; status; từng cửa gồm số đo phủ bì, kích thước kính, variant và giá; totalAreaM2 là tổng diện tích phủ bì các cửa (đã tính quantity), totalProjectPrice là tổng tiền tất cả cửa.',
  })
  @ApiResponse({
    status: 200,
    description:
      'Lấy chi tiết thành công với thông tin project, số đo/giá từng cửa, tổng diện tích và tổng giá project.',
  })
  async findOne(@Param('id') id: string) {
    return this.projectsService.findOne(id)
  }

  @Patch(':id/assign-surveyor')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Giao việc cho thợ đo & Cấu hình hệ nhôm công trình',
    description: `
### HƯỚNG DẪN 2 TRƯỜNG HỢP:
1. **TRƯỜNG HỢP 1 (system = XINGFA_65):**
   - Chỉ truyền: \`surveyorId\`, \`clientName\`, \`clientPhone\`, \`clientAddress\`, \`system: "XINGFA_65"\`.
   - **KHÔNG CẦN TRUYỀN**: \`glassType\` (mặc định \`TEMPERED_8MM\`), \`customSystemName\`, \`unitPricePerM2\` (mặc định 2.500.000 đ), \`customFormula\`.

2. **TRƯỜNG HỢP 2 (system = OTHER_SYSTEM):**
   - **BẮT BUỘC PHẢI TRUYỀN THÊM**:
     + \`customSystemName\`: Tên của loại nhôm nằm ngoài hệ thống (VD: "Xingfa 100 Biệt Thự").
     + \`glassType\`: Loại kính (VD: \`TEMPERED_10MM\`, \`TEMPERED_12MM\`...).
     + \`unitPricePerM2\`: Đơn giá đ/m2 (VD: 3200000).
     + \`customFormula\`: Bắt buộc phải có **ít nhất 1 trong 3 loại công thức**: \`casementDoor\`, \`casementWindow\` hoặc \`fixedWindow\`.
    `,
  })
  @ApiBody({
    type: AssignSurveyorDto,
    examples: {
      '1. Trường hợp 1: XINGFA_65 (Chuẩn xưởng - Tối giản)': {
        value: {
          surveyorId: 'uuid-tho-do-khao-sat',
          clientName: 'Anh Nam Villa Ecopark',
          clientPhone: '0988776655',
          clientAddress: 'Biệt thự B2-08, Khu đô thị Ecopark, Hưng Yên',
          system: 'XINGFA_65',
        },
      },
      '2. Trường hợp 2: OTHER_SYSTEM (Nhôm ngoài - Đủ tên, kính, giá & ít nhất 1 công thức)': {
        value: {
          surveyorId: 'uuid-tho-do-khao-sat',
          clientName: 'Anh Nam Villa Ecopark',
          clientPhone: '0988776655',
          clientAddress: 'Biệt thự B2-08, Khu đô thị Ecopark, Hưng Yên',
          system: 'OTHER_SYSTEM',
          customSystemName: 'Xingfa 100 Biệt Thự',
          glassType: 'TEMPERED_10MM',
          unitPricePerM2: 3200000,
          customFormula: {
            casementDoor: {
              singlePanel: {
                widthDeduction: 80,
                heightDeduction: 45,
                glassDeduction: 145,
              },
            },
          },
        },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Phân công và cấu hình công trình thành công' })
  async assignSurveyor(@Param('id') id: string, @Body() dto: AssignSurveyorDto, @CurrentUser() user: User) {
    return this.projectsService.assignSurveyor(id, dto, user.id)
  }

  @Patch(':id/assign-fabricator')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Giao project cho một thợ cắt',
    description:
      'Giao project cho đúng một tài khoản đang hoạt động có role WORKSHOP_FABRICATOR. Chỉ cho phép khi project ở PRODUCTION_CONFIRMED (sau khi đã duyệt sản xuất và sẵn sàng cắt). Đây là phân công trực tiếp trên project, không tạo Task.',
  })
  @ApiBody({
    type: AssignFabricatorDto,
    examples: {
      'Giao cho một thợ cắt': {
        value: { fabricatorId: 'e5db1081-c751-4d53-9aeb-fc4709f06f32' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Đã giao project cho thợ cắt' })
  async assignFabricator(@Param('id') id: string, @Body() dto: AssignFabricatorDto, @CurrentUser() user: User) {
    return this.projectsService.assignFabricator(id, dto, user.id)
  }

  @Patch(':id/assign-installers')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Giao project cho nhiều thợ lắp',
    description:
      'Giao project cho danh sách một hoặc nhiều tài khoản đang hoạt động có role ON_SITE_INSTALLER. Chỉ cho phép khi project ở MANUFACTURING. Mỗi lần gọi truyền danh sách đầy đủ và thay thế nhóm được giao trước đó. Đây là phân công trực tiếp trên project, không tạo Task.',
  })
  @ApiBody({
    type: AssignInstallersDto,
    examples: {
      'Giao cho nhóm thợ lắp': {
        value: {
          installerIds: ['e5db1081-c751-4d53-9aeb-fc4709f06f32', '18bb88d4-bbdf-4715-a6f6-0c3f2d56a36a'],
        },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Đã giao project cho nhóm thợ lắp' })
  async assignInstallers(@Param('id') id: string, @Body() dto: AssignInstallersDto, @CurrentUser() user: User) {
    return this.projectsService.assignInstallers(id, dto, user.id)
  }

  @Patch(':id/unit-price')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Điều chỉnh đơn giá cuối cùng cho dự án đã khảo sát',
    description: `
Chỉ dùng sau khi toàn bộ bộ cửa đã được đo và dự án ở trạng thái \`QUOTED\`, trước khi duyệt kỹ thuật/sản xuất.

Đơn giá mới áp dụng riêng cho dự án này. Hệ thống giữ nguyên số đo, tính lại giá của từng cửa theo diện tích phủ bì × \`unitPricePerM2\` × số lượng, rồi cập nhật \`totalAreaM2\` và \`totalQuoted\`. Có thể gọi lại endpoint này khi dự án vẫn ở \`QUOTED\`; mọi lần thay đổi được ghi audit log.

Sau khi cập nhật, gọi \`GET /api/v1/projects/{id}\` để lấy báo giá chi tiết mới nhất.
    `,
  })
  @ApiBody({
    type: UpdateProjectUnitPriceDto,
    examples: {
      'Giá ưu đãi riêng cho khách quen': {
        value: { unitPricePerM2: 2200000 },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Đã cập nhật đơn giá và tính lại tổng báo giá' })
  @ApiResponse({ status: 400, description: 'Dự án chưa khảo sát xong hoặc không còn ở trạng thái QUOTED' })
  async updateUnitPrice(@Param('id') id: string, @Body() dto: UpdateProjectUnitPriceDto, @CurrentUser() user: User) {
    return this.projectsService.updateUnitPrice(id, dto, user.id)
  }

  @Patch(':id/status')
  @Roles(UserRole.SHOP_OWNER, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: 'Cập nhật trạng thái tiến độ công trình (FSM Engine)',
    description:
      'Chỉ dùng cho các bước sau khi đã duyệt sản xuất: PRODUCTION_CONFIRMED → MANUFACTURING → READY_TO_SHIP → INSTALLING → QC_PASSED → HANDED_OVER → SETTLED. Trạng thái SURVEYING/QUOTED do luồng khảo sát và API approve-technical quản lý; không thể dùng endpoint này để bỏ qua đo đạc hoặc duyệt kỹ thuật. Tự động kiểm tra chốt chặn QC xưởng và QC hiện trường.',
  })
  @ApiResponse({ status: 200, type: ProjectResponseDto })
  async updateStatus(@Param('id') id: string, @Body() dto: UpdateProjectStatusDto, @CurrentUser() user: User) {
    return this.projectsService.updateStatus(id, dto.status, user.role, user.id)
  }

  @Patch(':id')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Cập nhật thông tin công trình',
    description: 'Chỉnh sửa tên công trình, SĐT khách hàng, địa chỉ thi công.',
  })
  @ApiResponse({ status: 200, type: ProjectResponseDto })
  async update(@Param('id') id: string, @Body() dto: UpdateProjectDto, @CurrentUser() user: User) {
    return this.projectsService.update(id, dto, user.id)
  }

  @Delete(':id')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Xóa hồ sơ công trình',
    description: 'Chỉ cho phép xóa khi công trình còn ở giai đoạn SURVEYING. Đã duyệt sản xuất sẽ bị chặn.',
  })
  @ApiResponse({ status: 200, description: 'Xóa thành công' })
  async remove(@Param('id') id: string, @CurrentUser() user: User) {
    return this.projectsService.remove(id, user.id)
  }
}
