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
// import { SubmitGlassQcDto } from './dto/submit-glass-qc.dto'
import { SubmitWorkshopQcDto } from './dto/submit-workshop-qc.dto'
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
  @Roles(
    UserRole.SHOP_OWNER,
    UserRole.SURVEYOR,
    UserRole.WORKSHOP_FABRICATOR,
    UserRole.QC_INSPECTOR,
    UserRole.ON_SITE_INSTALLER,
  )
  @ApiOperation({
    summary: '[QC / NHÂN SỰ] Danh sách toàn bộ project',
    description:
      'QC_INSPECTOR và các vai trò nghiệp vụ được phép lấy toàn bộ project để theo dõi tiến độ; có thể truyền status để lọc theo trạng thái. Response gồm thông tin project và tổng diện tích/giá đã tính. Dùng GET /api/v1/projects/{id} để xem đầy đủ chi tiết cửa và nhân sự được phân công.',
  })
  @ApiQuery({ name: 'status', enum: ProjectStatus, required: false })
  @ApiResponse({ status: 200, description: 'Danh sách project; truyền status nếu cần lọc', type: [ProjectResponseDto] })
  @ApiResponse({ status: 403, description: 'Tài khoản không thuộc vai trò được phép xem danh sách project' })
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

  @Get('available-fabricators')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Danh sách thợ cắt và tình trạng rảnh/bận',
    description:
      'Trả các tài khoản WORKSHOP_FABRICATOR đang hoạt động, trạng thái isAvailable và các project đang ở PRODUCTION_CONFIRMED được giao cho từng thợ. Thợ được xem là bận cắt khi còn project ở PRODUCTION_CONFIRMED; sau khi QC cắt đạt và project chuyển MANUFACTURING thì không còn tính là đang bận cắt.',
  })
  @ApiResponse({
    status: 200,
    description: 'Danh sách thợ cắt cùng trạng thái khả dụng và project đang xử lý',
    schema: {
      example: [
        {
          id: 'worker-uuid',
          fullName: 'Nguyễn Văn A',
          phone: '0900000000',
          role: 'WORKSHOP_FABRICATOR',
          isAvailable: false,
          activeProjects: [
            {
              id: 'project-uuid',
              code: 'PRJ-2026-001',
              name: 'Công trình nhà phố',
              clientName: 'Trần Văn B',
              status: 'PRODUCTION_CONFIRMED',
            },
          ],
        },
      ],
    },
  })
  async getAvailableFabricators() {
    return this.projectsService.findAvailableFabricators()
  }

  @Get('available-installers')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Danh sách thợ lắp và tình trạng rảnh/bận',
    description:
      'Trả các tài khoản ON_SITE_INSTALLER đang hoạt động, trạng thái isAvailable và các project đang ở MANUFACTURING được giao cho từng thợ. Thợ được xem là bận lắp khi còn project ở MANUFACTURING; khi project rời giai đoạn này, thợ được xem là khả dụng cho phân công mới.',
  })
  @ApiResponse({
    status: 200,
    description: 'Danh sách thợ lắp cùng trạng thái khả dụng và project đang xử lý',
    schema: {
      example: [
        {
          id: 'worker-uuid',
          fullName: 'Nguyễn Văn C',
          phone: '0911111111',
          role: 'ON_SITE_INSTALLER',
          isAvailable: true,
          activeProjects: [],
        },
      ],
    },
  })
  async getAvailableInstallers() {
    return this.projectsService.findAvailableInstallers()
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
      'Lấy chi tiết thành công. Response có assignedFabricator (thợ cắt hoặc null) và assignedInstallers (danh sách thợ lắp, có thể rỗng), mỗi nhân sự gồm id, fullName, phone, role; ngoài ra có thông tin project, thợ đo, số đo/giá từng cửa, tổng diện tích và tổng giá project.',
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

  @ApiTags('Luồng 3: Sản xuất & QC')
  @Post(':id/qc/cutting')
  @Roles(UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[QC] Ghi nhận kiểm tra kích thước nhôm sau khi cắt',
    description:
      'QC đối chiếu thực tế bằng thước với danh sách cut-list của luồng 2. Nếu không đạt, bắt buộc gửi failReason và URL ảnh minh chứng; project giữ PRODUCTION_CONFIRMED để thợ cắt làm lại và QC có thể kiểm tra lại bằng lần gửi mới. Nếu đạt, hệ thống ghi biên bản và tự chuyển project sang MANUFACTURING.',
  })
  @ApiBody({
    type: SubmitWorkshopQcDto,
    examples: {
      passed: {
        summary: 'Cắt đạt',
        value: {
          isPassed: true,
          checkItems: { measurementsMatchCutList: true, allRequiredPiecesChecked: true },
        },
      },
      failed: {
        summary: 'Cắt chưa đạt',
        value: {
          isPassed: false,
          failReason: 'Thanh nhôm mã D01-KBĐ dài hơn cut-list 5 mm',
          checkItems: { measurementsMatchCutList: false, allRequiredPiecesChecked: true },
          evidenceKeys: ['projects/project-uuid/qc/cutting/image-uuid.jpg'],
        },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Đã lưu biên bản QC; project tự chuyển MANUFACTURING nếu đạt' })
  @ApiResponse({ status: 400, description: 'Project không ở PRODUCTION_CONFIRMED hoặc dữ liệu QC không hợp lệ' })
  async submitCuttingQc(@Param('id') id: string, @Body() dto: SubmitWorkshopQcDto, @CurrentUser() user: User) {
    return this.projectsService.submitCuttingQc(id, dto, user.id)
  }

  @ApiTags('Luồng 3: Sản xuất & QC')
  @Post(':id/qc/frame-installation')
  @Roles(UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[QC] Ghi nhận kiểm tra khung sau khi thợ lắp hoàn thành',
    description:
      'QC kiểm tra thực tế khung đã lắp và đối chiếu bản 2D. API lưu từng lần kiểm tra; lần không đạt bắt buộc có lý do và ảnh minh chứng để chủ xưởng xem lịch sử, thợ lắp sửa lại rồi QC gửi lần kiểm tra mới. Lần đạt mới nhất là điều kiện chuyển READY_TO_SHIP.',
  })
  @ApiBody({
    type: SubmitWorkshopQcDto,
    examples: {
      passed: {
        summary: 'Khung lắp đạt',
        value: { isPassed: true, checkItems: { matches2d: true, frameJointsChecked: true } },
      },
      failed: {
        summary: 'Khung lắp chưa đạt',
        value: {
          isPassed: false,
          failReason: 'Thanh đứng bên trái lắp sai vị trí so với bản 2D',
          checkItems: { matches2d: false },
          evidenceKeys: ['projects/project-uuid/qc/frame-installation/image-uuid.jpg'],
        },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Đã lưu kết quả QC khung' })
  @ApiResponse({ status: 400, description: 'Project không ở MANUFACTURING hoặc dữ liệu QC không hợp lệ' })
  async submitFrameQc(@Param('id') id: string, @Body() dto: SubmitWorkshopQcDto, @CurrentUser() user: User) {
    return this.projectsService.submitFrameQc(id, dto, user.id)
  }

  // @ApiTags('Luồng 3: Sản xuất & QC')
  // @Post(':id/qc/glass')
  // @Roles(UserRole.QC_INSPECTOR)
  // @ApiOperation({
  //   summary: '[QC] Kiểm tra kính giao về và cập nhật trạng thái đơn kính',
  //   description:
  //     'QC có thể gửi một phần project trong mỗi lần gọi, chỉ gồm các bộ cửa đang ORDERED cần kiểm tra ở lần đó; các bộ cửa không gửi không thay đổi trạng thái. Backend xác minh project đang MANUFACTURING, đơn kính ORDERED, từng doorId đang ORDERED và mỗi bộ cửa được gửi có đủ chính xác toàn bộ glassItemId của bộ đó từ GET /api/v1/glass-orders/projects/{projectId}. Kích thước chuẩn được lấy từ database, không nhận từ client. Bộ cửa chuyển glassStatus ORDERED → DELIVERED khi mọi tấm kính trong bộ đạt. Nếu có tấm lỗi, cả bộ cửa giữ ORDERED; backend lưu số đo thực tế, lý do và object key ảnh B2 vào biên bản để SHOP_OWNER xem. Có thể QC lại các bộ ORDERED sau khi nhà cung cấp giao bù. GlassOrder toàn project chỉ chuyển DELIVERED khi mọi bộ cửa đều DELIVERED.',
  // })
  // @ApiBody({
  //   type: SubmitGlassQcDto,
  //   examples: {
  //     passed: {
  //       summary: 'Một bộ cửa đạt kiểm tra kính',
  //       value: {
  //         doors: [
  //           {
  //             doorId: 'e957e094-5eaf-416c-a986-d17ac193939d',
  //             glasses: [
  //               {
  //                 glassItemId: 'aa10c5fd-42db-4a12-b110-a9af887c1006',
  //                 actualWidthMm: 715,
  //                 actualHeightMm: 2010,
  //                 isPassed: true,
  //               },
  //               {
  //                 glassItemId: 'd00bb826-2404-43c0-9bc0-165dc4226aba',
  //                 actualWidthMm: 328,
  //                 actualHeightMm: 1288,
  //                 isPassed: true,
  //               },
  //             ],
  //           },
  //         ],
  //       },
  //     },
  //     failed: {
  //       summary: 'Một bộ cửa chưa đạt; bộ đó tiếp tục ORDERED',
  //       value: {
  //         doors: [
  //           {
  //             doorId: '2e7c539e-f43f-478c-b6b7-789045604c08',
  //             glasses: [
  //               {
  //                 glassItemId: '39701da8-013c-4dc7-bc63-cd8de8ab4375',
  //                 actualWidthMm: 723,
  //                 actualHeightMm: 2010,
  //                 isPassed: false,
  //                 failReason: 'Chiều rộng lớn hơn kích thước đặt 8 mm',
  //                 evidenceKeys: ['projects/project-uuid/qc/glass/image-uuid.jpg'],
  //               },
  //             ],
  //           },
  //         ],
  //       },
  //     },
  //   },
  // })
  // @ApiResponse({
  //   status: 200,
  //   description:
  //     'Đã lưu QC từng bộ cửa; response cho biết glassStatus DELIVERED/ORDERED của từng bộ và trạng thái GlassOrder toàn project',
  // })
  // @ApiResponse({ status: 400, description: 'Project chưa tới giai đoạn QC kính hoặc chưa có đơn kính ORDERED' })
  // async submitGlassQc(@Param('id') id: string, @Body() dto: SubmitGlassQcDto, @CurrentUser() user: User) {
  //   return this.projectsService.submitGlassQc(id, dto, user.id)
  // }

  @ApiTags('Luồng 3: Sản xuất & QC')
  @Patch(':id/qc/ready-to-ship')
  @Roles(UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[QC] Chuyển project sang READY_TO_SHIP sau khi kiểm tra khung và kính',
    description:
      'Chỉ chuyển khi project đang MANUFACTURING, kết quả QC khung mới nhất là đạt, mọi Door.glassStatus đều DELIVERED và GlassOrder toàn project đã DELIVERED. Nếu một trong các điều kiện chưa thỏa, API trả 400 và không đổi trạng thái.',
  })
  @ApiResponse({ status: 200, description: 'Project đã chuyển sang READY_TO_SHIP' })
  @ApiResponse({ status: 400, description: 'QC khung hoặc QC kính chưa đạt' })
  async markReadyToShip(@Param('id') id: string, @CurrentUser() user: User) {
    return this.projectsService.markReadyToShip(id, user.id)
  }

  @ApiTags('Luồng 3: Sản xuất & QC')
  @Get(':id/qc/production-history')
  @Roles(UserRole.QC_INSPECTOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[QC / CHỦ XƯỞNG] Xem lịch sử QC sản xuất và kính',
    description:
      'Trả các biên bản QC cắt, QC khung, QC kính theo thời gian giảm dần, gồm lý do lỗi, hạng mục kiểm tra, object key ảnh minh chứng và người kiểm tra. Để xem ảnh trong bucket private, gọi GET /projects/{id}/qc/evidence-url?key={objectKey} để nhận URL có thời hạn.',
  })
  @ApiResponse({ status: 200, description: 'Lịch sử QC sản xuất và trạng thái đơn kính' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy project' })
  async getProductionQcHistory(@Param('id') id: string) {
    return this.projectsService.getProductionQcHistory(id)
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
      'Chỉ dùng cho các bước tiến độ hợp lệ. Luồng 3 dùng các endpoint QC chuyên biệt: QC cắt đạt mới chuyển MANUFACTURING; READY_TO_SHIP yêu cầu lần QC khung mới nhất đạt, lần QC kính mới nhất đạt và GlassOrder DELIVERED. Endpoint này cũng áp dụng các chốt chặn tương ứng và không thể bỏ qua kết quả QC.',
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
