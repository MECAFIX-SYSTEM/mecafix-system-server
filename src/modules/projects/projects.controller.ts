import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common'
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiQuery,
  ApiBody,
  ApiParam,
  ApiConsumes,
} from '@nestjs/swagger'
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express'
import { memoryStorage } from 'multer'
import { ProjectsService } from './projects.service'
import { CreateProjectDto } from './dto/create-project.dto'
import { UpdateProjectDto } from './dto/update-project.dto'
import { AssignSurveyorDto } from './dto/assign-surveyor.dto'
import { RequestAdditionalDoorSurveyDto } from './dto/request-additional-door-survey.dto'
import { UpdateSurveyorProjectDetailsDto } from './dto/update-surveyor-project-details.dto'
import { UpdateProjectStatusDto } from './dto/update-project-status.dto'
import { UpdateProjectUnitPriceDto } from './dto/update-project-unit-price.dto'
import { UpdateProjectTotalPriceDto } from './dto/update-project-total-price.dto'
import { ApplyProjectDiscountDto } from './dto/apply-project-discount.dto'
import { QueryProjectDiscountsDto } from './dto/query-project-discounts.dto'
import { DiscountStatisticsQueryDto } from './dto/discount-statistics-query.dto'
import { ConfirmDepositDto } from './dto/confirm-deposit.dto'
import { AssignFabricatorDto } from './dto/assign-fabricator.dto'
import { SubmitGlassQcDto } from './dto/submit-glass-qc.dto'
import { SubmitWorkshopQcDto } from './dto/submit-workshop-qc.dto'
import { SubmitSurveyQcDto } from './dto/submit-survey-qc.dto'
import { SubmitSiteQcDto } from './dto/submit-site-qc.dto'
import { SubmitHandoverQcDto } from './dto/submit-handover-qc.dto'
import { CompleteHandoverDto } from './dto/complete-handover.dto'
import { CreateProjectExpenseDto } from './dto/create-project-expense.dto'
import { UpdateProjectExpenseDto } from './dto/update-project-expense.dto'
import { CancelProjectDto } from './dto/cancel-project.dto'
import { QueryQcOverviewDto } from './dto/query-qc-overview.dto'
import { QueryWorkAssignmentsDto } from './dto/query-work-assignments.dto'
import { QueryCheckInEvidenceDto } from './dto/query-check-in-evidence.dto'
import { QueryMaterialUsageStatisticsDto } from './dto/query-material-usage-statistics.dto'
import { StartQcStageDto } from './dto/start-qc-stage.dto'
import { ProjectResponseDto } from './dto/project-response.dto'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { Roles } from '../../common/decorators/roles.decorator'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { ProjectStatus, QcStage, User, UserRole } from '@prisma/client'
import type { QcEvidenceFile } from '../qc/qc-evidence-storage.service'
import { JwtPayload } from '../auth/jwt.strategy'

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
    description:
      'Tên khách hàng, số điện thoại và địa chỉ là bắt buộc. Mã công trình được tự tạo nếu không truyền. Hệ nhôm gợi ý, màu mặc định và ngày giờ bàn giao dự kiến là tùy chọn; biến thể và hệ nhôm thực tế sẽ được thợ đo khai báo riêng cho từng bộ cửa.',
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
      'SURVEYOR nhận dự án được giao qua assignedToId; trong mỗi cửa có trạng thái surveyQcStatus và surveyQcFailReason gần nhất để biết cửa nào cần đo lại. SURVEYOR gửi số đo của từng cửa bằng PATCH /doors/{doorId}; cửa sẽ chuyển sang PENDING để QC kiểm tra. WORKSHOP_FABRICATOR nhận dự án được giao qua assignedFabricatorId; ON_SITE_INSTALLER nhận các dự án có bộ cửa được giao cho mình (task lắp khung / thi công theo từng bộ cửa), và chỉ thấy các bộ cửa của mình.',
  })
  @ApiResponse({ status: 200, type: [ProjectResponseDto] })
  async findMyAssigned(@CurrentUser() user: User) {
    return this.projectsService.findMyAssignedProjects(user.id, user.role)
  }

  @Get('work-assignments')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Theo dõi task khảo sát và cắt',
    description:
      'Lấy người được giao, project, trạng thái, thời điểm giao/bắt đầu/kết thúc, hạn dueAt, cờ isOverdue và công đoạn hiện tại của thợ cắt (kiểm tra nhôm, chờ QC, cắt, chờ QC chốt). Công đoạn được suy ra từ dữ liệu kiểm tra/QC/cắt nên tự cập nhật sau thao tác tương ứng, không cần API đổi công đoạn riêng. Có thể lọc theo projectId, assignedToId, taskType, status hoặc overdueOnly.',
  })
  @ApiResponse({ status: 200, description: 'Danh sách task khảo sát và cắt kèm tình trạng đúng hạn' })
  async getWorkAssignments(@Query() query: QueryWorkAssignmentsDto) {
    return this.projectsService.getWorkAssignments(query)
  }

  @Post('work-tasks/:taskId/start')
  @Roles(UserRole.SURVEYOR, UserRole.WORKSHOP_FABRICATOR, UserRole.ON_SITE_INSTALLER)
  @ApiOperation({
    summary: '[THỢ ĐO / THỢ CẮT / THỢ LẮP / THỢ THI CÔNG] Bắt đầu task được giao',
    description:
      'Chỉ người được giao task tương ứng mới bắt đầu được. Bắt buộc gửi ảnh hiện trường / minh chứng bằng field `file` (JPEG/PNG/WebP, tối đa 10 MB) cho cả thợ đo (SURVEY), thợ cắt (CUT_ALUMINUM) và thợ lắp / thi công (FRAME_ASSEMBLY, ON_SITE_INSTALLATION, HANDOVER_CLEANING). Task lắp khung chỉ bắt đầu khi dự án MANUFACTURING; task thi công chỉ bắt đầu khi dự án READY_TO_SHIP hoặc INSTALLING. Ghi startedAt lần đầu, lưu ảnh vào progressImages và chuyển trạng thái sang IN_PROGRESS.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiParam({ name: 'taskId', description: 'ID task nhận từ danh sách project được giao' })
  @ApiResponse({ status: 200, description: 'Task đã chuyển sang IN_PROGRESS' })
  @UseInterceptors(FileInterceptor('file'))
  async startWorkTask(
    @Param('taskId') taskId: string,
    @CurrentUser() user: User,
    @UploadedFile() file?: QcEvidenceFile,
  ) {
    return this.projectsService.startWorkTask(taskId, user.id, user.role, file)
  }

  @ApiTags('Luồng 3-4: QC theo từng thợ')
  @Get('qc/worker-queue')
  @Roles(UserRole.QC_INSPECTOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[QC / CHỦ XƯỞNG] Hàng chờ QC gom theo từng thợ: bộ cửa nào của thợ nào đang chờ kiểm',
    description:
      'Chỉ gồm bộ cửa mà thợ đã báo xong (task DONE) và chưa QC (PENDING). frameDoors: lắp khung (dự án MANUFACTURING). siteDoors: thi công khung + kính (dự án INSTALLING). cleaningDoors: vệ sinh bàn giao (dự án INSTALLING / QC_PASSED / HANDING_OVER). Lọc theo projectId hoặc workerId. Dùng doorId trong từng dòng để gọi POST /projects/{id}/qc/frame-installation/doors/{doorId} POST /projects/{id}/qc/on-site-installation/doors/{doorId} hoặc POST /projects/{id}/qc/handover/doors/{doorId}.',
  })
  @ApiQuery({ name: 'projectId', required: false })
  @ApiQuery({ name: 'workerId', required: false })
  @ApiResponse({ status: 200, description: 'Hàng chờ QC theo từng thợ' })
  async getQcWorkerQueue(@Query('projectId') projectId?: string, @Query('workerId') workerId?: string) {
    return this.projectsService.getQcWorkerQueue({ projectId, workerId })
  }

  @ApiTags('Luồng 3-4: QC theo từng thợ')
  @Get('qc/worker-stats')
  @Roles(UserRole.QC_INSPECTOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[QC / CHỦ XƯỞNG] Thống kê tỷ lệ QC đạt / lỗi theo từng thợ và từng công đoạn',
    description:
      'Tính từ biên bản QC có workerId: QC khung (FRAME_INSTALLATION_INSPECTION), nghiệm thu lắp đặt (ON_SITE_INSPECTION), vệ sinh bàn giao (FINAL_HANDOVER). Biên bản cũ chưa có workerId không được tính. Lọc theo projectId nếu cần.',
  })
  @ApiQuery({ name: 'projectId', required: false })
  @ApiResponse({ status: 200, description: 'Thống kê QC theo từng thợ' })
  async getQcWorkerStats(@Query('projectId') projectId?: string) {
    return this.projectsService.getQcWorkerStats({ projectId })
  }

  @ApiTags('Luồng 1: Khảo sát & QC số đo')
  @Get('qc/survey/pending')
  @Roles(UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[QC] Lấy danh sách bộ cửa đang chờ duyệt số đo',
    description:
      'Trả các bộ cửa có surveyQcStatus=PENDING thuộc project đang khảo sát, gồm số đo, project và SURVEYOR được phân công.',
  })
  @ApiResponse({ status: 200, description: 'Danh sách bộ cửa chờ QC khảo sát' })
  async getPendingSurveyQc() {
    return this.projectsService.getPendingSurveyQc()
  }

  @ApiTags('Dashboard QC & Quản lý chất lượng')
  @Get('qc-overview')
  @Roles(UserRole.SHOP_OWNER, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / QC] Bảng điều khiển quan sát toàn diện tình hình QC của tất cả dự án',
    description: `
Lấy toàn bộ thông tin QC của các dự án được chia theo 3 nhóm tiến độ:
- **upcoming (Sắp duyệt)**: Dự án ở \`PRODUCTION_CONFIRMED\` (thợ chuẩn bị cắt nhôm), \`READY_TO_SHIP\` (đã xuất xưởng, chuẩn bị tới công trình).
- **in_progress (Đang duyệt)**: Dự án ở \`MANUFACTURING\` (đang QC cắt, khung, kính), \`INSTALLING\` (đang QC lắp đặt hiện trường & vệ sinh).
- **completed (Đã duyệt)**: Dự án ở \`QC_PASSED\` (đạt 100% lắp đặt), \`HANDING_OVER\` & \`HANDED_OVER\` (đạt 100% vệ sinh & hoàn tất công trình).

Mỗi dự án trả về đầy đủ:
- Tỷ lệ hoàn thành của từng công đoạn QC (Cắt nhôm, Khung cửa, Kính, Lắp đặt hiện trường, Vệ sinh bàn giao).
- Công đoạn hiện tại đang cần QC can thiệp (\`currentQcStage\`).
- Biên bản QC mới nhất (\`latestQcTicket\`) gồm người kiểm, thời gian, kết quả Đạt/Chưa đạt và lý do lỗi.
- Tổng số lượng dự án theo từng nhóm (badge counters).
    `,
  })
  @ApiResponse({ status: 200, description: 'Dữ liệu tổng quan tiến độ QC toàn diện' })
  async getQcOverview(@Query() query: QueryQcOverviewDto) {
    return this.projectsService.getQcOverview(query)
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
      'Trả các tài khoản WORKSHOP_FABRICATOR đang hoạt động, trạng thái isAvailable và các project đang ở QUOTED hoặc PRODUCTION_CONFIRMED được giao cho từng thợ. Thợ được xem là bận khi còn project ở QUOTED (đang kiểm tra cây nhôm) hoặc PRODUCTION_CONFIRMED (đang cắt); sau khi QC cắt đạt và project chuyển MANUFACTURING thì không còn tính là đang bận cắt.',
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
      'Trả các tài khoản ON_SITE_INSTALLER đang hoạt động, trạng thái isAvailable và các bộ cửa (task lắp khung / thi công) chưa xong của từng thợ. Nhiều thợ có thể cùng làm 1 project, mỗi bộ cửa 1 thợ. Thợ khả dụng khi không còn bộ cửa nào ở trạng thái TODO / IN_PROGRESS / REWORK.',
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

  @Get('discounts/statistics')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Thống kê tổng hợp số tiền giảm giá và hiệu quả khuyến mãi',
    description:
      'Tổng hợp số công trình giảm giá, tổng doanh thu gốc (subtotalQuoted), tổng số tiền chiết khấu (discountAmount), doanh thu thực thu (totalQuoted), tỷ lệ % giảm giá trung bình, phân nhóm theo loại giảm giá và phân nhóm theo lý do giảm giá.',
  })
  @ApiResponse({ status: 200, description: 'Báo cáo thống kê khuyến mãi' })
  async getDiscountStatistics(@Query() query: DiscountStatisticsQueryDto) {
    return this.projectsService.getDiscountStatistics(query)
  }

  @Get('discounts')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Danh sách công trình có áp dụng khuyến mãi',
    description:
      'Lấy danh sách các công trình có áp dụng giảm giá/khuyến mãi (discountAmount > 0), hỗ trợ lọc theo khoảng thời gian, hình thức giảm giá (PERCENTAGE/FIXED_AMOUNT), tìm kiếm từ khóa và phân trang.',
  })
  @ApiResponse({ status: 200, description: 'Danh sách công trình có khuyến mãi kèm phân trang' })
  async findDiscounts(@Query() query: QueryProjectDiscountsDto) {
    return this.projectsService.findDiscounts(query)
  }

  @Get(':id/customer-quote')
  @Roles(UserRole.QC_INSPECTOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[QC / CHỦ XƯỞNG] Lấy báo giá để trao đổi với khách hàng',
    description:
      'Chỉ trả báo giá khi project đã QUOTED. Trả thông tin khách hàng, giá từng cửa, giảm giá và tổng tiền để QC_INSPECTOR có thể tư vấn cho khách; không chốt project hay đổi trạng thái.',
  })
  @ApiResponse({ status: 200, description: 'Thông tin khách hàng và báo giá theo từng cửa.' })
  async getCustomerQuote(@Param('id') id: string) {
    return this.projectsService.getCustomerQuote(id)
  }

  @Get('owner/check-in-evidences')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Quản lý ảnh minh chứng check-in tới chỗ làm của nhân viên & QC',
    description:
      'Tổng hợp ảnh minh chứng khi thợ (SURVEYOR, WORKSHOP_FABRICATOR, ON_SITE_INSTALLER) bấm bắt đầu task, ảnh check-in theo công đoạn của QC_INSPECTOR và ảnh đo từng bộ cửa. Hỗ trợ lọc theo projectId, userId, role, sourceType, fromDate/toDate và trả sẵn imageUrls (presigned URL từ Backblaze B2) để hiển thị ngay.',
  })
  @ApiResponse({ status: 200, description: 'Danh sách minh chứng check-in kèm summary và presigned imageUrls' })
  async getCheckInEvidences(@Query() query: QueryCheckInEvidenceDto) {
    return this.projectsService.getCheckInEvidences(query)
  }

  @Get('owner/material-usage-statistics')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Thống kê hệ nhôm, loại kính và kiểu biến thể cửa dùng nhiều nhất',
    description:
      'Xếp hạng các hệ nhôm, loại kính và kiểu biến thể cửa theo mức độ phổ biến (Dùng nhiều nhất / Phổ biến / Trung bình / Ít dùng) kèm nhận xét tổng hợp và ảnh biến thể cửa; không trả về số đếm thô. Mặc định loại trừ các công trình đã hủy (CANCELLED) và hỗ trợ lọc theo khoảng thời gian fromDate/toDate.',
  })
  @ApiResponse({ status: 200, description: 'Bảng xếp hạng hệ nhôm, loại kính và kiểu biến thể cửa' })
  async getMaterialUsageStatistics(@Query() query: QueryMaterialUsageStatisticsDto) {
    return this.projectsService.getMaterialUsageStatistics(query)
  }

  @Get(':id')
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Xem toàn bộ chi tiết công trình, số đo từng cửa và báo giá',
    description:
      'Trả thông tin khách hàng, thợ đo, thợ cắt và nhóm thợ lắp được phân công; thời gian tạo/cập nhật project; status; từng cửa gồm số đo phủ bì, kích thước kính, variant và giá; totalAreaM2 là tổng diện tích phủ bì các cửa (đã tính quantity), totalQuoted là tổng tiền báo giá công trình sau giảm giá.',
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
    summary: '[CHỦ XƯỞNG] Giao việc cho thợ đo và cập nhật thông tin công trình',
    description: `
Thời hạn bắt buộc: truyền \`durationHours\`, \`durationMinutes\`, hoặc cả hai (khi gửi cả hai, phút là phần lẻ 0-59). Tổng từ 1 phút đến 720 giờ.

Thông tin khách hàng đã nhập khi tạo project nên không cần gửi lại. Hệ nhôm gợi ý, màu nhôm và ngày giờ bàn giao là tùy chọn. Hệ nhôm/công thức thực tế được chọn riêng trên từng cửa bởi thợ đo qua \`POST /api/v1/doors/preset-doors/{projectId}\`.
    `,
  })
  @ApiBody({
    type: AssignSurveyorDto,
    examples: {
      'XINGFA_65 - thời hạn 24 giờ': {
        value: {
          surveyorId: 'uuid-tho-do-khao-sat',
          durationHours: 24,
          system: 'XINGFA_65',
          aluminumColor: 'Đen nhám',
          expectedDeliveryAt: '2026-12-15T17:00:00+07:00',
        },
      },
      'OTHER_SYSTEM - thời hạn 90 phút': {
        value: {
          surveyorId: 'uuid-tho-do-khao-sat',
          durationMinutes: 90,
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
      'XINGFA_65 - thời hạn 1 giờ 30 phút': {
        value: {
          surveyorId: 'uuid-tho-do-khao-sat',
          durationHours: 1,
          durationMinutes: 30,
          clientName: 'Anh Nam Villa Ecopark',
          clientPhone: '0988776655',
          clientAddress: 'Biệt thự B2-08, Khu đô thị Ecopark, Hưng Yên',
          system: 'XINGFA_65',
        },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Phân công và cấu hình công trình thành công' })
  async assignSurveyor(@Param('id') id: string, @Body() dto: AssignSurveyorDto, @CurrentUser() user: User) {
    return this.projectsService.assignSurveyor(id, dto, user.id)
  }

  @Post(':id/request-additional-door-survey')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Giao khảo sát bổ sung sau khi đã báo giá',
    description:
      'Chỉ dùng khi project đang QUOTED. Tạo task khảo sát mới, giao cho SURVEYOR và đưa project về SURVEYING để người được giao thêm bộ cửa/đo lại. Sau khi nhập số đo và QC duyệt, project được báo giá lại.',
  })
  @ApiResponse({ status: 201, description: 'Đã giao task khảo sát bổ sung và chuyển project về SURVEYING.' })
  async requestAdditionalDoorSurvey(
    @Param('id') id: string,
    @Body() dto: RequestAdditionalDoorSurveyDto,
    @CurrentUser() user: User,
  ) {
    return this.projectsService.requestAdditionalDoorSurvey(id, dto, user.id)
  }

  @Patch(':id/assign-fabricator')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Giao project cho một thợ cắt',
    description:
      'Giao project cho đúng một tài khoản đang hoạt động có role WORKSHOP_FABRICATOR và tạo Task CUT_ALUMINUM với hạn theo durationMinutes, durationHours hoặc kết hợp (durationHours + durationMinutes từ 0 đến 59). Cho phép thời hạn từ 1 phút đến 720 giờ. Cho phép khi project ở QUOTED hoặc PRODUCTION_CONFIRMED. Có thể đổi thợ/gia hạn khi task chưa bắt đầu hoặc đang REWORK; task hiện hành được cập nhật, không hủy/tạo task mới.',
  })
  @ApiBody({
    type: AssignFabricatorDto,
    examples: {
      'Giao cho một thợ cắt': {
        value: { fabricatorId: 'e5db1081-c751-4d53-9aeb-fc4709f06f32', durationHours: 48 },
      },
      'Thời hạn lẻ 1 giờ 30 phút': {
        value: { fabricatorId: 'e5db1081-c751-4d53-9a9b-fc4709f06f32', durationHours: 1, durationMinutes: 30 },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Đã giao project cho thợ cắt' })
  async assignFabricator(@Param('id') id: string, @Body() dto: AssignFabricatorDto, @CurrentUser() user: User) {
    return this.projectsService.assignFabricator(id, dto, user.id)
  }

  @ApiTags('Dashboard QC & Quản lý chất lượng')
  @Post(':id/qc/start')
  @Roles(UserRole.QC_INSPECTOR)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: '[QC] Bắt đầu công đoạn kiểm tra & gửi ảnh minh chứng có mặt tại hiện trường/xưởng',
    description:
      'Mỗi công đoạn QC (SURVEY_INSPECTION, MATERIAL_INSPECTION, CUTTING_INSPECTION, FRAME_INSTALLATION_INSPECTION, GLASS_INSPECTION, ON_SITE_INSPECTION, FINAL_HANDOVER) của từng công trình yêu cầu QC bấm bắt đầu và gửi ảnh minh chứng có mặt (`file`) trước khi được phép gọi các API duyệt QC tương ứng.',
  })
  @ApiParam({ name: 'id', description: 'ID công trình (UUID)' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['stage', 'file'],
      properties: {
        stage: { type: 'string', enum: Object.values(QcStage) },
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Đã ghi nhận bắt đầu công đoạn QC và lưu ảnh minh chứng' })
  async startQcStage(
    @Param('id') id: string,
    @Body() dto: StartQcStageDto,
    @CurrentUser() user: User,
    @UploadedFile() file?: QcEvidenceFile,
  ) {
    return this.projectsService.startQcStage(id, dto.stage, user.id, file)
  }

  @ApiTags('Dashboard QC & Quản lý chất lượng')
  @Get(':id/qc/start-status')
  @Roles(UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[QC] Kiểm tra trạng thái đã bắt đầu & gửi ảnh minh chứng cho công đoạn QC của công trình',
    description:
      'Truyền query `stage` để kiểm tra riêng 1 công đoạn (trả `started: boolean`), hoặc bỏ trống để lấy danh sách tất cả công đoạn đã bắt đầu của QC hiện tại cho công trình này.',
  })
  @ApiParam({ name: 'id', description: 'ID công trình (UUID)' })
  @ApiQuery({ name: 'stage', enum: QcStage, required: false })
  @ApiResponse({ status: 200, description: 'Trạng thái check-in QC của công trình' })
  async getQcStartStatus(@Param('id') id: string, @CurrentUser() user: User, @Query('stage') stage?: QcStage) {
    return this.projectsService.getQcStartStatus(id, user.id, stage)
  }

  @ApiTags('Luồng 3: Sản xuất & QC')
  @Post(':id/qc/cutting')
  @Roles(UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[QC] Chốt kiểm tra công đoạn cắt của cả project (đạt → MANUFACTURING)',
    description:
      'Quy trình: thợ cắt đánh dấu từng thanh đã cắt (PATCH /cut-list/{itemId}/cut-status), QC duyệt từng thanh (PATCH /cut-list/items/{itemId}/qc hoặc POST /cut-list/items/bulk-qc-pass). **isPassed = true**: bắt buộc mọi dòng thanh đã cắt và QC đạt, nếu còn thanh chưa đạt trả 400 kèm danh sách mã thanh; hệ thống ghi biên bản và tự chuyển project sang MANUFACTURING. **isPassed = false**: bắt buộc failReason và ảnh minh chứng; ghi biên bản lỗi cấp project, project giữ PRODUCTION_CONFIRMED. Thanh lỗi cụ thể nên được trả bằng PATCH /cut-list/items/{itemId}/qc để thợ cắt biết thanh nào cần cắt lại.',
  })
  @ApiBody({
    type: SubmitWorkshopQcDto,
    examples: {
      passed: {
        summary: 'Cắt đạt (mọi thanh đã QC đạt)',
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
  @ApiResponse({
    status: 400,
    description:
      'Project không ở PRODUCTION_CONFIRMED, dữ liệu QC không hợp lệ, hoặc còn thanh chưa cắt / chưa QC đạt khi isPassed = true',
  })
  async submitCuttingQc(@Param('id') id: string, @Body() dto: SubmitWorkshopQcDto, @CurrentUser() user: User) {
    return this.projectsService.submitCuttingQc(id, dto, user.id)
  }

  @ApiTags('Luồng 1: Khảo sát & QC số đo')
  @Post(':id/qc/survey/doors/:doorId')
  @Roles(UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[QC] Duyệt hoặc từ chối số đo của một bộ cửa',
    description:
      'Chỉ xử lý cửa đang PENDING. Duyệt đạt chuyển cửa sang APPROVED; từ chối chuyển sang REJECTED và bắt buộc có failReason. Mỗi lần kiểm tra tạo QcTicket stage SURVEY_INSPECTION. Project chỉ chuyển QUOTED khi tất cả cửa đều APPROVED.',
  })
  @ApiParam({ name: 'id', description: 'ID project' })
  @ApiParam({ name: 'doorId', description: 'ID bộ cửa đang chờ QC' })
  @ApiBody({
    type: SubmitSurveyQcDto,
    examples: {
      passed: {
        summary: 'Duyệt số đo đạt',
        value: { isPassed: true, checkItems: { dimensionsMatchOpening: true, componentMeasurementsComplete: true } },
      },
      rejected: {
        summary: 'Từ chối, yêu cầu đo lại',
        value: {
          isPassed: false,
          failReason: 'Chiều rộng khoang BOTTOM chưa chính xác',
          checkItems: { dimensionsMatchOpening: false },
          evidenceKeys: [],
        },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Đã lưu kết quả QC cho bộ cửa' })
  @ApiResponse({ status: 409, description: 'Cửa không còn ở trạng thái chờ QC' })
  async submitSurveyQc(
    @Param('id') id: string,
    @Param('doorId') doorId: string,
    @Body() dto: SubmitSurveyQcDto,
    @CurrentUser() user: User,
  ) {
    return this.projectsService.submitSurveyQc(id, doorId, dto, user.id)
  }

  @ApiTags('Luồng 3: Sản xuất & QC')
  @Post(':id/qc/frame-installation/doors/:doorId')
  @Roles(UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[QC] Kiểm tra khung của MỘT bộ cửa sau khi thợ lắp ráp xong (đạt / lỗi kèm ảnh)',
    description:
      'QC kiểm tra thực tế khung đã ráp và đối chiếu bản 2D. Chỉ khi project ở MANUFACTURING và thợ lắp đã báo ráp xong bộ cửa (PATCH /cut-list/doors/{doorId}/assembled). **Đạt**: Door.frameQcStatus = PASSED. **Lỗi**: bắt buộc failReason + evidenceKeys; frameQcStatus = REJECTED, mọi thanh của bộ về isAssembled = false để thợ lắp ráp lại; ráp lại xong thợ lắp báo lại và bộ về PENDING chờ QC kiểm lại. Mỗi lần ghi 1 biên bản QC (QcTicket, doorId) để chủ xưởng xem lịch sử. Mọi bộ PASSED là điều kiện để PATCH /qc/ready-to-ship.',
  })
  @ApiParam({ name: 'id', description: 'ID project (UUID)' })
  @ApiParam({ name: 'doorId', description: 'ID bộ cửa, lấy từ GET /projects/{projectId}/cut-list/ready-for-assembly' })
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
  @ApiResponse({
    status: 201,
    description: 'Đã lưu kết quả QC khung của bộ cửa',
    schema: {
      example: {
        success: true,
        data: {
          message: 'QC khung bộ cửa D1 đạt.',
          doorId: 'd6ff18a2-50d5-4176-82d2-64122744ca6f',
          doorCode: 'D1',
          frameQcStatus: 'PASSED',
          qcTicketId: 'ticket-uuid',
          remainingDoorsNotPassed: 2,
          allFramesPassed: false,
        },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'Project không ở MANUFACTURING, bộ cửa chưa ráp xong, thiếu lý do/ảnh hoặc ảnh không thuộc project',
  })
  @ApiResponse({ status: 404, description: 'Không tìm thấy bộ cửa trong công trình' })
  async submitDoorFrameQc(
    @Param('id') id: string,
    @Param('doorId') doorId: string,
    @Body() dto: SubmitWorkshopQcDto,
    @CurrentUser() user: User,
  ) {
    return this.projectsService.submitDoorFrameQc(id, doorId, dto, user.id)
  }

  @ApiTags('Luồng 3: Sản xuất & QC')
  @Get(':id/qc/frame-status')
  @Roles(UserRole.QC_INSPECTOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[QC / CHỦ XƯỞNG] Xem tiến độ ráp và QC khung theo từng bộ cửa',
    description:
      'Trả từng bộ cửa: số dòng thanh, số dòng đã ráp, isAssembled, frameQcStatus (PENDING | PASSED | REJECTED), lý do lỗi gần nhất và qcTickets[] gồm lịch sử biên bản QC: người kiểm, kết quả, checklist, lý do và ảnh minh chứng; kèm summary và allFramesPassed.',
  })
  @ApiParam({ name: 'id', description: 'ID project (UUID)' })
  @ApiResponse({ status: 200, description: 'Tiến độ ráp và QC khung' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy project' })
  async getFrameStatus(@Param('id') id: string) {
    return this.projectsService.getFrameStatus(id)
  }

  @ApiTags('Luồng 3: Sản xuất & QC')
  @Post(':id/qc/glass')
  @Roles(UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[QC] Duyệt kính giao về (đạt: glassItemIds; lỗi: failedGlasses kèm ảnh minh chứng)',
    description:
      'projectId nằm trên URL. Body gồm glassItemIds (tấm đạt) và/hoặc failedGlasses (tấm lỗi: glassItemId + failReason + evidenceKeys). Ảnh minh chứng upload trước bằng POST /projects/{id}/qc/evidence?category=glass để lấy object key. Backend xác minh project đang QUOTED, PRODUCTION_CONFIRMED hoặc MANUFACTURING; mọi glassItemId thuộc project và đang ORDERED (DoorGlassItem.status). Tấm đạt chuyển ORDERED → DELIVERED; tấm lỗi giữ ORDERED và được ghi vào biên bản QC (lý do + ảnh) để SHOP_OWNER xem qua GET /projects/{id}/qc/production-history. Có thể QC lại tấm lỗi sau khi nhà cung cấp giao bù. Kính toàn project được xem là DELIVERED khi mọi tấm đều DELIVERED.',
  })
  @ApiBody({
    type: SubmitGlassQcDto,
    examples: {
      approve: {
        summary: 'Duyệt các tấm kính đạt',
        value: {
          glassItemIds: ['aa10c5fd-42db-4a12-b110-a9af887c1006', 'd00bb826-2404-43c0-9bc0-165dc4226aba'],
        },
      },
      failed: {
        summary: 'Có tấm kính lỗi (kèm ảnh minh chứng); tấm lỗi vẫn ORDERED',
        value: {
          failedGlasses: [
            {
              glassItemId: '39701da8-013c-4dc7-bc63-cd8de8ab4375',
              failReason: 'Kính bị trầy xước ở góc dưới bên trái',
              evidenceKeys: ['projects/project-uuid/qc/glass/image-uuid.jpg'],
            },
          ],
        },
      },
      mixed: {
        summary: 'Vừa có tấm đạt vừa có tấm lỗi',
        value: {
          glassItemIds: ['aa10c5fd-42db-4a12-b110-a9af887c1006'],
          failedGlasses: [
            {
              glassItemId: '39701da8-013c-4dc7-bc63-cd8de8ab4375',
              failReason: 'Kính bị nứt cạnh',
              evidenceKeys: ['projects/project-uuid/qc/glass/image-uuid.jpg'],
            },
          ],
        },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description:
      'Đã ghi nhận QC kính; trả passedDoors, failedDoors (kèm lý do/ảnh), remainingGlassCount và allGlassDelivered',
  })
  @ApiResponse({
    status: 400,
    description:
      'Project chưa tới giai đoạn QC kính, tấm kính không thuộc project / không ORDERED, thiếu ảnh minh chứng cho tấm lỗi hoặc ảnh không thuộc project',
  })
  async submitGlassQc(@Param('id') id: string, @Body() dto: SubmitGlassQcDto, @CurrentUser() user: User) {
    return this.projectsService.submitGlassQc(id, dto, user.id)
  }

  @ApiTags('Luồng 3: Sản xuất & QC')
  @Patch(':id/qc/ready-to-ship')
  @Roles(UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[QC] Chuyển project sang READY_TO_SHIP sau khi kiểm tra khung và kính',
    description:
      'Chỉ chuyển khi project đang MANUFACTURING, mọi thanh đã ráp, **mọi bộ cửa có frameQcStatus = PASSED** (xem GET /qc/frame-status), dự án đã chốt đơn kính và mọi DoorGlassItem.status đều DELIVERED. Nếu một trong các điều kiện chưa thỏa, API trả 400 và không đổi trạng thái.',
  })
  @ApiResponse({ status: 200, description: 'Project đã chuyển sang READY_TO_SHIP' })
  @ApiResponse({ status: 400, description: 'QC khung (còn bộ chưa đạt) hoặc QC kính chưa đạt' })
  async markReadyToShip(@Param('id') id: string, @CurrentUser() user: User) {
    return this.projectsService.markReadyToShip(id, user.id)
  }

  @ApiTags('Luồng 3: Sản xuất & QC')
  @Get(':id/qc/production-history')
  @Roles(UserRole.QC_INSPECTOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary:
      '[QC / CHỦ XƯỞNG] Xem lịch sử toàn bộ biên bản QC của dự án (đo, kiểm tra nhôm, cắt, khung, kính, vệ sinh)',
    description:
      'Trả các biên bản QC số đo (SURVEY_INSPECTION), kiểm tra cây nhôm (MATERIAL_INSPECTION), cắt (từng thanh, hàng loạt, cấp project), QC khung (từng bộ cửa), QC kính và vệ sinh bàn giao (FINAL_HANDOVER) theo thời gian giảm dần, gồm lý do lỗi, hạng mục kiểm tra, object key ảnh minh chứng, người kiểm tra và bộ cửa (door) nếu có. Phân biệt công đoạn bằng field stage. Biên bản có cutItemId là QC từng thanh; có doorId là QC theo bộ cửa; MATERIAL_INSPECTION không có doorId. Để xem ảnh trong bucket private, gọi GET /projects/{id}/qc/evidence-url?key={objectKey} để nhận URL có thời hạn.',
  })
  @ApiResponse({ status: 200, description: 'Lịch sử QC sản xuất và trạng thái đơn kính' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy project' })
  async getProductionQcHistory(@Param('id') id: string) {
    return this.projectsService.getProductionQcHistory(id)
  }

  @ApiTags('Luồng 1: Khảo sát & QC số đo')
  @Get(':id/qc/survey-history')
  @Roles(UserRole.QC_INSPECTOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[QC / CHỦ XƯỞNG] Xem lịch sử biên bản QC số đo của thợ đo',
    description:
      'Trả các biên bản QC số đo (QcTicket stage SURVEY_INSPECTION) theo thời gian giảm dần: bộ cửa, người QC, kết quả đạt / lỗi, lý do lỗi, checkItems (checklist và số đo tại thời điểm QC), object key ảnh minh chứng. Kèm thợ đo được phân công (assignedSurveyor), trạng thái QC số đo hiện tại từng bộ cửa (doors[].surveyQcStatus) và tổng hợp totalTickets / passedTickets / failedTickets. Xem ảnh bằng GET /projects/{id}/qc/evidence-url?key={objectKey}.',
  })
  @ApiParam({ name: 'id', description: 'ID công trình (UUID)' })
  @ApiResponse({ status: 200, description: 'Lịch sử biên bản QC số đo' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy công trình' })
  async getSurveyQcHistory(@Param('id') id: string) {
    return this.projectsService.getSurveyQcHistory(id)
  }

  @ApiTags('Luồng 3: Sản xuất & QC')
  @Get(':id/qc/material-history')
  @Roles(UserRole.QC_INSPECTOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[QC / CHỦ XƯỞNG] Xem lịch sử biên bản QC kiểm tra cây nhôm của thợ cắt',
    description:
      'Trả các biên bản QC kiểm tra cây nhôm trước khi cắt (QcTicket stage MATERIAL_INSPECTION) theo thời gian giảm dần: người QC, kết quả đạt / lỗi, lý do lỗi, object key ảnh minh chứng. checkItems gồm ruleId, profileCode, trimMm, fabricatorNote (duyệt từng loại cây) hoặc bulkPassedRuleIds, profiles, count (duyệt đạt hàng loạt). Biên bản loại này không có doorId. Kèm thợ cắt được giao (assignedFabricator) và tổng hợp totalTickets / passedTickets / failedTickets.',
  })
  @ApiParam({ name: 'id', description: 'ID công trình (UUID)' })
  @ApiResponse({ status: 200, description: 'Lịch sử biên bản QC kiểm tra cây nhôm' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy công trình' })
  async getMaterialQcHistory(@Param('id') id: string) {
    return this.projectsService.getMaterialQcHistory(id)
  }

  // =========================================================================
  // LUỒNG 4: THI CÔNG & NGHIỆM THU LẮP ĐẶT HIỆN TRƯỜNG (ON_SITE_INSPECTION)
  // =========================================================================

  @ApiTags('Luồng 4: Thi công & QC hiện trường')
  @Post(':id/qc/on-site-installation/doors/:doorId')
  @Roles(UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[QC] Nghiệm thu lắp đặt hiện trường cho MỘT bộ cửa (4 tiêu chí kỹ thuật)',
    description: `
Đánh giá nghiệm thu lắp đặt hoàn thiện (khung + kính) tại nhà khách hàng cho từng bộ cửa theo 4 tiêu chí:
1. **Khung bao & Cố định**: Vuông góc, thẳng nivo, bám chắc vào tường, bơm keo bọt nở và silicone chống thấm kỹ.
2. **Thẩm mỹ & Mối nối**: Màu nhôm đều, không xước, góc cắt 45 độ kín khít không lệch mí.
3. **Vận hành**: Đóng mở nhẹ êm, khít gioăng cao su, không xệ cánh, khóa chốt khớp chặt.
4. **Chống nước**: Lỗ thoát nước thông thoáng, xịt nước thử không bị ngấm vào nhà.

- **isPassed = true**: Cả 4 tiêu chí phải đạt. Bộ cửa chuyển \`siteQcStatus = PASSED\`. Bắt buộc gửi ảnh minh chứng từng tiêu chí để lưu bằng chứng đối chiếu sau này. Thợ có thể tiến hành vệ sinh hoàn thiện ngay cho bộ cửa này. Khi **toàn bộ cửa** đều đạt, dự án tự động chuyển sang \`QC_PASSED\`.
- **isPassed = false**: Bắt buộc nhập \`failReason\` và ảnh minh chứng lỗi để chủ xưởng và thợ lắp xử lý khắc phục. Bộ cửa chuyển \`siteQcStatus = REJECTED\`.
    `,
  })
  @ApiParam({ name: 'id', description: 'ID công trình (UUID)' })
  @ApiParam({ name: 'doorId', description: 'ID bộ cửa cần nghiệm thu' })
  @ApiBody({ type: SubmitSiteQcDto })
  @ApiResponse({
    status: 201,
    description: 'Đã lưu biên bản nghiệm thu lắp đặt hiện trường',
    schema: {
      example: {
        success: true,
        data: {
          message: 'Nghiệm thu lắp đặt bộ cửa D1 ĐẠT chuẩn.',
          doorId: 'door-uuid',
          doorCode: 'D1',
          siteQcStatus: 'PASSED',
          qcTicketId: 'ticket-uuid',
          remainingDoorsNotPassed: 0,
          allDoorsSitePassed: true,
          projectStatus: 'QC_PASSED',
        },
      },
    },
  })
  async submitSiteQc(
    @Param('id') id: string,
    @Param('doorId') doorId: string,
    @Body() dto: SubmitSiteQcDto,
    @CurrentUser() user: User,
  ) {
    return this.projectsService.submitSiteQc(id, doorId, user.id, dto)
  }

  @ApiTags('Luồng 4: Thi công & QC hiện trường')
  @Get(':id/qc/site-status')
  @Roles(UserRole.QC_INSPECTOR, UserRole.SHOP_OWNER, UserRole.ON_SITE_INSTALLER)
  @ApiOperation({
    summary: '[QC / CHỦ XƯỞNG / THỢ LẮP] Xem tiến độ thi công & nghiệm thu lắp đặt hiện trường của dự án',
    description:
      'Trả danh sách toàn bộ các bộ cửa của dự án kèm trạng thái nghiệm thu lắp đặt (siteQcStatus: PENDING | PASSED | REJECTED), người kiểm, ngày kiểm, lý do lỗi, và danh sách đội thợ lắp.',
  })
  @ApiParam({ name: 'id', description: 'ID công trình (UUID)' })
  @ApiResponse({ status: 200, description: 'Tiến độ nghiệm thu lắp đặt hiện trường' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy công trình' })
  async getSiteStatus(@Param('id') id: string) {
    return this.projectsService.getSiteStatus(id)
  }

  @ApiTags('Luồng 4: Thi công & QC hiện trường')
  @Get(':id/qc/site-history')
  @Roles(UserRole.QC_INSPECTOR, UserRole.SHOP_OWNER, UserRole.ON_SITE_INSTALLER)
  @ApiOperation({
    summary: '[QC / CHỦ XƯỞNG / THỢ LẮP] Xem lịch sử biên bản nghiệm thu lắp đặt hiện trường',
    description:
      'Trả danh sách toàn bộ các biên bản nghiệm thu hiện trường (QcTicket stage: ON_SITE_INSPECTION) của dự án theo thứ tự mới nhất trước. Bao gồm chi tiết 4 tiêu chí kỹ thuật (checkItems), lý do lỗi (failReason), danh sách key ảnh minh chứng (evidenceImages), thông tin bộ cửa và nhân sự kiểm định.',
  })
  @ApiParam({ name: 'id', description: 'ID công trình (UUID)' })
  @ApiResponse({ status: 200, description: 'Lịch sử biên bản nghiệm thu lắp đặt hiện trường' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy công trình' })
  async getSiteQcHistory(@Param('id') id: string) {
    return this.projectsService.getSiteQcHistory(id)
  }

  // =========================================================================
  // LUỒNG 5: VỆ SINH & NGHIỆM THU BÀN GIAO NỘI BỘ (FINAL_HANDOVER)
  // =========================================================================

  @ApiTags('Luồng 5: Vệ sinh & Nghiệm thu bàn giao nội bộ')
  @Post(':id/qc/handover/doors/:doorId')
  @Roles(UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[QC] Nghiệm thu vệ sinh & phụ kiện bàn giao cho MỘT bộ cửa (3 tiêu chí)',
    description: `
Đánh giá nghiệm thu vệ sinh và rà soát phụ kiện bàn giao cho từng bộ cửa theo 3 tiêu chí:
1. **Lột màng bảo vệ**: Đã bóc sạch băng keo, màng nilon bảo vệ trên toàn bộ khung nhôm và kính.
2. **Lau kính & Hút bụi**: Kính sạch trong 2 mặt, không dính vệt keo/silicone, hút sạch bụi bẩn rãnh ray trượt.
3. **Phụ kiện bàn giao**: Đầy đủ phụ kiện (chìa khóa cơ, nắp chụp lỗ vít, hít/chặn cửa).

- **Điều kiện tiên quyết**: Bộ cửa phải có \`siteQcStatus = PASSED\` (đã nghiệm thu lắp đặt xong ở Luồng 4), đã được giao thợ vệ sinh (\`POST /door-assignments/projects/{id}/cleaning\`) và thợ đã báo xong (\`POST /door-assignments/tasks/{taskId}/complete-cleaning\`). Bộ đã \`handoverQcStatus = PASSED\` không chấm lại.
- **isPassed = true**: Cả 3 tiêu chí phải đạt. Bộ cửa chuyển \`handoverQcStatus = PASSED\`. Bắt buộc gửi ảnh minh chứng hoàn thiện.
- **isPassed = false**: Bắt buộc nhập \`failReason\` và ảnh minh chứng lỗi. Bộ cửa chuyển \`handoverQcStatus = REJECTED\`, task vệ sinh về \`REWORK\` để đúng thợ đó làm lại (QC/chủ xưởng có thể giao lại / gia hạn qua API cleaning).
- Khi 100% các bộ cửa đạt \`handoverQcStatus = PASSED\`, hệ thống tự động thông báo Chủ xưởng để tiến hành chốt hoàn thành bàn giao.
    `,
  })
  @ApiParam({ name: 'id', description: 'ID công trình (UUID)' })
  @ApiParam({ name: 'doorId', description: 'ID bộ cửa cần nghiệm thu vệ sinh' })
  @ApiBody({ type: SubmitHandoverQcDto })
  @ApiResponse({
    status: 201,
    description: 'Đã lưu biên bản nghiệm thu vệ sinh & phụ kiện bàn giao',
  })
  async submitHandoverQc(
    @Param('id') id: string,
    @Param('doorId') doorId: string,
    @Body() dto: SubmitHandoverQcDto,
    @CurrentUser() user: User,
  ) {
    return this.projectsService.submitHandoverQc(id, doorId, user.id, dto)
  }

  @ApiTags('Luồng 5: Vệ sinh & Nghiệm thu bàn giao nội bộ')
  @Get(':id/qc/handover-status')
  @Roles(UserRole.QC_INSPECTOR, UserRole.SHOP_OWNER, UserRole.ON_SITE_INSTALLER)
  @ApiOperation({
    summary: '[QC / CHỦ XƯỞNG / THỢ LẮP] Xem tiến độ vệ sinh & phụ kiện bàn giao toàn bộ cửa',
    description:
      'Trả danh sách toàn bộ các bộ cửa kèm trạng thái lắp đặt (siteQcStatus) và trạng thái vệ sinh bàn giao (handoverQcStatus), tỷ lệ hoàn thành và cờ readyForCompleteHandover.',
  })
  @ApiParam({ name: 'id', description: 'ID công trình (UUID)' })
  @ApiResponse({ status: 200, description: 'Tiến độ nghiệm thu vệ sinh & bàn giao' })
  async getHandoverStatus(@Param('id') id: string) {
    return this.projectsService.getHandoverStatus(id)
  }

  @ApiTags('Luồng 5: Vệ sinh & Nghiệm thu bàn giao nội bộ')
  @Get(':id/qc/handover-history')
  @Roles(UserRole.QC_INSPECTOR, UserRole.SHOP_OWNER, UserRole.ON_SITE_INSTALLER)
  @ApiOperation({
    summary: '[QC / CHỦ XƯỞNG / THỢ LẮP] Xem lịch sử biên bản nghiệm thu vệ sinh & bàn giao',
    description:
      'Trả danh sách toàn bộ các biên bản nghiệm thu (QcTicket stage: FINAL_HANDOVER) của dự án, bao gồm chi tiết 3 tiêu chí, lý do lỗi, ảnh minh chứng, bộ cửa và nhân sự QC kiểm định.',
  })
  @ApiParam({ name: 'id', description: 'ID công trình (UUID)' })
  @ApiResponse({ status: 200, description: 'Lịch sử biên bản nghiệm thu vệ sinh bàn giao' })
  async getHandoverQcHistory(@Param('id') id: string) {
    return this.projectsService.getHandoverQcHistory(id)
  }

  @ApiTags('Luồng 5: Vệ sinh & Nghiệm thu bàn giao nội bộ')
  @Get(':id/handover-settlement')
  @Roles(UserRole.SHOP_OWNER, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / QC] Bảng tính đối soát thu tiền cuối trước khi chốt bàn giao',
    description:
      'Tính tổng tiền phải thu cuối = Tổng báo giá - Tiền cọc + Phát sinh khách trả. Nếu người gọi là SHOP_OWNER sẽ hiển thị thêm chi phí vật tư, nhân công, chi phí phát sinh xưởng chịu và lợi nhuận ước tính (QC sẽ bị ẩn thông tin chi phí và lợi nhuận).',
  })
  @ApiParam({ name: 'id', description: 'ID công trình (UUID)' })
  @ApiResponse({ status: 200, description: 'Bảng tính đối soát thu tiền cuối' })
  async getHandoverSettlement(@Param('id') id: string, @CurrentUser() user: User) {
    return this.projectsService.getHandoverSettlement(id, user.role)
  }

  @ApiTags('Luồng 5: Vệ sinh & Nghiệm thu bàn giao nội bộ')
  @Post(':id/qc-passed')
  @Roles(UserRole.QC_INSPECTOR, UserRole.SHOP_OWNER)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @ApiOperation({
    summary: '[QC] Chuyển dự án sang QC_PASSED (đồng bộ đạt cả lắp đặt và vệ sinh)',
    description:
      'QC_INSPECTOR (hoặc SHOP_OWNER) xác nhận nghiệm thu công trình. Hệ thống tự động đồng bộ tất cả cửa sang PASSED (lắp đặt & vệ sinh bàn giao) nếu không có bộ cửa nào bị REJECTED. Dự án chuyển từ INSTALLING sang QC_PASSED.',
  })
  @ApiParam({ name: 'id', description: 'ID công trình (UUID)' })
  @ApiResponse({ status: 200, description: 'Dự án đã chuyển sang QC_PASSED thành công' })
  @ApiResponse({ status: 400, description: 'Còn cửa bị đánh giá không đạt (REJECTED)' })
  markProjectQcPassed(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.projectsService.markProjectQcPassed(id, user.sub)
  }

  @ApiTags('Luồng 5: Vệ sinh & Nghiệm thu bàn giao nội bộ')
  @Post(':id/complete-handover')
  @Roles(UserRole.SHOP_OWNER)
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage() }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Xác nhận hoàn tất nghiệm thu bàn giao công trình (HANDED_OVER)',
    description: `
Chủ xưởng bấm hoàn tất bàn giao sau khi toàn bộ cửa đã được QC nghiệm thu vệ sinh đạt chuẩn (100% bộ cửa có \`handoverQcStatus = PASSED\`).
Công trình chính thức chuyển trạng thái sang \`HANDED_OVER\`, tự động tính toán lợi nhuận gộp thực tế (actualGrossProfit) và lưu ảnh chứng từ thanh toán cuối (nếu có).
Hệ thống bắn thông báo hoàn tất đến Chủ xưởng, QC và toàn bộ đội thợ thi công.
    `,
  })
  @ApiParam({ name: 'id', description: 'ID công trình (UUID)' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary', description: 'Ảnh khách chuyển khoản thanh toán cuối (bắt buộc)' },
        note: { type: 'string', description: 'Ghi chú tổng kết bàn giao (tùy chọn)' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Công trình hoàn tất bàn giao thành công' })
  @ApiResponse({ status: 400, description: 'Thiếu ảnh chứng từ thanh toán hoặc chưa đủ điều kiện bàn giao' })
  async completeHandover(
    @Param('id') id: string,
    @Body() dto: CompleteHandoverDto,
    @CurrentUser() user: User,
    @UploadedFile() file?: QcEvidenceFile,
  ) {
    return this.projectsService.completeHandover(id, user.id, dto, file)
  }

  // =========================================================================
  // QUẢN LÝ CHI PHÍ PHÁT SINH (PROJECT EXPENSES)
  // =========================================================================

  @ApiTags('Quản lý chi phí phát sinh')
  @Post(':id/expenses')
  @Roles(UserRole.SHOP_OWNER, UserRole.ON_SITE_INSTALLER, UserRole.WORKSHOP_FABRICATOR)
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage() }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / THỢ] Thêm một khoản chi phí phát sinh (kèm ảnh hóa đơn/chứng từ)',
    description:
      'Chỉ được nhập khi công trình đang ở giai đoạn sản xuất hoặc lắp đặt. Thợ gửi chi phí sẽ mặc định người chịu là WORKSHOP (xưởng chịu); chỉ SHOP_OWNER mới có quyền gán CLIENT (khách trả). Validate amount > 0.',
  })
  @ApiParam({ name: 'id', description: 'ID công trình (UUID)' })
  @ApiResponse({ status: 201, description: 'Thêm khoản chi phí thành công' })
  async createExpense(
    @Param('id') id: string,
    @Body() dto: CreateProjectExpenseDto,
    @CurrentUser() user: User,
    @UploadedFile() file?: QcEvidenceFile,
  ) {
    return this.projectsService.createExpense(id, dto, user.id, user.role, file)
  }

  @ApiTags('Quản lý chi phí phát sinh')
  @Get(':id/expenses')
  @Roles(UserRole.SHOP_OWNER, UserRole.ON_SITE_INSTALLER, UserRole.WORKSHOP_FABRICATOR, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / THỢ / QC] Xem danh sách và bảng tổng kết chi phí phát sinh của công trình',
    description:
      'Trả về tổng chi phí phát sinh (totalExpenses), chi phí khách chịu (clientPayTotal), chi phí xưởng chịu (workshopPayTotal) và danh sách chi tiết các khoản kèm URL xem ảnh hóa đơn.',
  })
  @ApiParam({ name: 'id', description: 'ID công trình (UUID)' })
  @ApiResponse({ status: 200, description: 'Danh sách và tổng kết chi phí phát sinh' })
  async findExpenses(@Param('id') id: string) {
    return this.projectsService.findExpenses(id)
  }

  @ApiTags('Quản lý chi phí phát sinh')
  @Patch(':id/expenses/:expenseId')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Chỉnh sửa khoản chi phí phát sinh (nội dung, số tiền, bên chịu chi phí)',
    description: 'Chỉ SHOP_OWNER được chỉnh sửa. Không thể chỉnh sửa khi dự án đã HANDED_OVER hoặc đã CANCELLED.',
  })
  @ApiParam({ name: 'id', description: 'ID công trình (UUID)' })
  @ApiParam({ name: 'expenseId', description: 'ID khoản chi phí (UUID)' })
  @ApiResponse({ status: 200, description: 'Cập nhật khoản chi phí thành công' })
  async updateExpense(
    @Param('id') id: string,
    @Param('expenseId') expenseId: string,
    @Body() dto: UpdateProjectExpenseDto,
    @CurrentUser() user: User,
  ) {
    return this.projectsService.updateExpense(id, expenseId, dto, user.id)
  }

  @ApiTags('Quản lý chi phí phát sinh')
  @Delete(':id/expenses/:expenseId')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Xóa khoản chi phí phát sinh',
    description: 'Chỉ SHOP_OWNER được xóa. Không thể xóa khi dự án đã HANDED_OVER hoặc đã CANCELLED.',
  })
  @ApiParam({ name: 'id', description: 'ID công trình (UUID)' })
  @ApiParam({ name: 'expenseId', description: 'ID khoản chi phí (UUID)' })
  @ApiResponse({ status: 200, description: 'Xóa khoản chi phí thành công' })
  async deleteExpense(@Param('id') id: string, @Param('expenseId') expenseId: string, @CurrentUser() user: User) {
    return this.projectsService.deleteExpense(id, expenseId, user.id)
  }

  // =========================================================================
  // HỦY ĐƠN HÀNG CÓ CỌC (CANCEL PROJECT)
  // =========================================================================

  @ApiTags('Hủy đơn & Xử lý cọc')
  @Post(':id/cancel')
  @Roles(UserRole.SHOP_OWNER)
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage() }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Hủy đơn hàng và lưu chứng từ hoàn trả cọc (CANCELLED)',
    description: `
Chuyển trạng thái công trình sang \`CANCELLED\`.
- Điều kiện số tiền hoàn cọc: 0 <= refundAmount <= depositPaid (nếu đã nhận cọc).
- Nếu refundAmount > 0: Bắt buộc đính kèm ảnh chứng từ hoàn cọc (biên lai chuyển khoản).
- Nếu refundAmount = 0 (khách mất cọc): Không bắt buộc đính kèm ảnh chuyển khoản.
- Tự động đóng tất cả các task thi công đang dở của thợ (TODO, IN_PROGRESS, REWORK -> DONE) để tránh tồn đọng hoặc báo trễ hạn.
- Dự án CANCELLED sẽ tự động bị loại khỏi thống kê doanh thu và báo cáo chiết khấu.
    `,
  })
  @ApiParam({ name: 'id', description: 'ID công trình (UUID)' })
  @ApiResponse({ status: 200, description: 'Hủy đơn hàng thành công' })
  async cancelProject(
    @Param('id') id: string,
    @Body() dto: CancelProjectDto,
    @CurrentUser() user: User,
    @UploadedFile() file?: QcEvidenceFile,
  ) {
    return this.projectsService.cancelProject(id, dto, user.id, file)
  }

  @Patch(':id/unit-price')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[TƯƠNG THÍCH DỮ LIỆU CŨ] Điều chỉnh đơn giá chung cho dự án',
    description: `
Chỉ áp dụng cho project cũ chưa có giá snapshot riêng trên từng Door, sau khi toàn bộ bộ cửa đã được đo và dự án ở trạng thái \`QUOTED\`.

Project dùng danh mục giá theo từng bộ cửa phải cập nhật giá qua \`PATCH /api/v1/pricing-catalog/aluminum-systems/{system}\` và \`PATCH /api/v1/pricing-catalog/glass-types/{glassType}\`. Endpoint này sẽ từ chối các project có giá snapshot để tránh ghi sai báo giá.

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

  @Patch(':id/total-price')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Điều chỉnh tổng giá tiền báo giá (totalQuoted) cuối cùng cho dự án',
    description: `
Chỉ dùng sau khi toàn bộ bộ cửa đã được đo và dự án ở trạng thái \`QUOTED\`, trước khi duyệt kỹ thuật/sản xuất.

Cho phép chủ xưởng điều chỉnh trực tiếp tổng giá tiền báo giá cuối cùng của công trình (ví dụ: làm tròn tiền, chiết khấu hoặc thỏa thuận giá trọn gói với khách hàng). Mọi lần thay đổi được ghi audit log.

Có thể truyền \`totalPrice\` hoặc \`totalQuoted\`.
    `,
  })
  @ApiBody({
    type: UpdateProjectTotalPriceDto,
    examples: {
      'Chốt tổng tiền 5.700.000 đ': {
        value: { totalPrice: 5700000 },
      },
      'Hoặc truyền qua trường totalQuoted': {
        value: { totalQuoted: 5700000 },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Đã cập nhật tổng giá tiền báo giá cho dự án' })
  @ApiResponse({ status: 400, description: 'Dự án chưa khảo sát xong hoặc không còn ở trạng thái QUOTED' })
  async updateTotalPrice(@Param('id') id: string, @Body() dto: UpdateProjectTotalPriceDto, @CurrentUser() user: User) {
    return this.projectsService.updateTotalPrice(id, dto, user.id)
  }

  @Patch(':id/discount')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Áp dụng khuyến mãi / chiết khấu cho công trình ở trạng thái QUOTED',
    description:
      'Chỉ áp dụng khi toàn bộ bộ cửa đã khảo sát xong và project ở trạng thái QUOTED. Hỗ trợ giảm theo tỷ lệ % (PERCENTAGE) hoặc số tiền cố định (FIXED_AMOUNT). Hệ thống sẽ tự động lưu lại giá gốc (subtotalQuoted), số tiền đã giảm (discountAmount), lý do giảm giá (discountReason) để phục vụ quản lý và thống kê.',
  })
  @ApiResponse({ status: 200, description: 'Đã áp dụng khuyến mãi thành công' })
  @ApiResponse({ status: 400, description: 'Project không ở QUOTED hoặc giá trị giảm giá không hợp lệ' })
  async applyDiscount(@Param('id') id: string, @Body() dto: ApplyProjectDiscountDto, @CurrentUser() user: User) {
    return this.projectsService.applyDiscount(id, dto, user.id)
  }

  @Delete(':id/discount')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Hủy bỏ khuyến mãi và khôi phục giá gốc cho công trình',
    description:
      'Chỉ thực hiện khi project ở trạng thái QUOTED. Khôi phục lại totalQuoted bằng giá gốc subtotalQuoted và xóa thông tin khuyến mãi.',
  })
  @ApiResponse({ status: 200, description: 'Đã hủy khuyến mãi và khôi phục giá gốc thành công' })
  @ApiResponse({ status: 400, description: 'Project không ở QUOTED' })
  async removeDiscount(@Param('id') id: string, @CurrentUser() user: User) {
    return this.projectsService.removeDiscount(id, user.id)
  }

  @Patch(':id/status')
  @Roles(UserRole.SHOP_OWNER, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: 'Cập nhật trạng thái tiến độ công trình (FSM Engine)',
    description:
      'Chỉ dùng cho các bước tiến độ hợp lệ. Không dùng endpoint này để chuyển QUOTED sang PRODUCTION_CONFIRMED; phải gọi POST /projects/{id}/confirm-production với tiền cọc và ảnh xác nhận khách hàng. Các bước sau tiếp tục chịu chốt QC: MANUFACTURING yêu cầu mọi thanh nhôm đã cắt và QC đạt; READY_TO_SHIP yêu cầu khung đạt và mọi tấm kính đã DELIVERED.',
  })
  @ApiResponse({ status: 200, type: ProjectResponseDto })
  async updateStatus(@Param('id') id: string, @Body() dto: UpdateProjectStatusDto, @CurrentUser() user: User) {
    return this.projectsService.updateStatus(id, dto.status, user.role, user.id)
  }

  @Post(':id/confirm-production')
  @Roles(UserRole.SHOP_OWNER)
  @UseInterceptors(
    FilesInterceptor('files', 10, {
      storage: memoryStorage(),
      limits: { fileSize: 10 * 1024 * 1024, files: 10 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Ghi nhận tiền cọc và xác nhận khách đã chốt làm',
    description:
      'Đây là bước chốt cuối chỉ dành cho chủ xưởng. Gửi tiền cọc và ảnh chủ xưởng chọn trực tiếp qua multipart field files (tối đa 10 ảnh, mỗi ảnh tối đa 10MB). Backend tự lấy các ảnh chờ đã được chủ xưởng hoặc QC_INSPECTOR upload trước đó; frontend có thể hiển thị chúng từ GET /projects/{id}/customer-confirmation.pendingEvidence. Project chỉ chuyển sang PRODUCTION_CONFIRMED khi đang QUOTED, mọi cửa đã được QC số đo duyệt và có ít nhất một ảnh.',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['depositPaid'],
      properties: {
        depositPaid: { type: 'number', example: 25000000 },
        evidenceKeys: {
          type: 'string',
          description: 'Không bắt buộc; JSON array các key ảnh cũ do frontend gửi nếu cần.',
        },
        files: { type: 'array', items: { type: 'string', format: 'binary' } },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description:
      'Chủ xưởng chốt project sang PRODUCTION_CONFIRMED. depositPaid có thể nhập để ghi đè số tiền QC đã upload; nếu bỏ trống thì dùng số tiền đang chờ.',
  })
  async confirmProduction(
    @Param('id') id: string,
    @Body() dto: ConfirmDepositDto,
    @UploadedFiles() files: QcEvidenceFile[] | undefined,
    @CurrentUser() user: User,
  ) {
    return this.projectsService.confirmProduction(id, dto, user.id, files)
  }

  @Get(':id/customer-confirmation')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Xem thông tin khách hàng, tiền cọc và ảnh xác nhận chốt làm',
    description:
      'Trả thông tin khách hàng, tổng báo giá, tiền cọc hiện tại, pendingDepositPaid do QC/chủ xưởng đã nhập nhưng chưa chốt, ảnh đã chốt và pendingEvidence; mỗi ảnh có URL xem thời hạn 5 phút.',
  })
  @ApiResponse({ status: 200, description: 'Chi tiết xác nhận chốt làm và các URL ảnh minh chứng.' })
  async getCustomerConfirmation(@Param('id') id: string) {
    return this.projectsService.getCustomerConfirmation(id)
  }

  @Patch(':id/survey-details')
  @Roles(UserRole.SURVEYOR)
  @ApiOperation({
    summary: '[THỢ ĐO] Cập nhật màu nhôm mặc định và ngày giờ bàn giao dự kiến',
    description:
      'Chỉ thợ đo được phân công và đã bắt đầu task khảo sát mới được cập nhật khi project đang SURVEYING. Hệ nhôm thực tế được chọn riêng trên từng bộ cửa khi khai báo biến thể.',
  })
  @ApiResponse({ status: 200, description: 'Cập nhật thông tin khảo sát thành công' })
  async updateSurveyorProjectDetails(
    @Param('id') id: string,
    @Body() dto: UpdateSurveyorProjectDetailsDto,
    @CurrentUser() user: User,
  ) {
    return this.projectsService.updateSurveyorProjectDetails(id, dto, user.id)
  }

  @Patch(':id')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Cập nhật thông tin công trình',
    description:
      'Chỉnh sửa thông tin khách hàng/công trình, màu nhôm mặc định, hệ nhôm gợi ý và ngày giờ bàn giao dự kiến.',
  })
  @ApiResponse({ status: 200, type: ProjectResponseDto })
  async update(@Param('id') id: string, @Body() dto: UpdateProjectDto, @CurrentUser() user: User) {
    return this.projectsService.update(id, dto, user.id)
  }

  @Delete(':id')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Xóa hồ sơ công trình',
    description:
      'Chỉ cho phép xóa khi công trình còn ở trạng thái PENDING hoặc SURVEYING. Đã qua bước khảo sát / duyệt sản xuất sẽ bị chặn.',
  })
  @ApiResponse({ status: 200, description: 'Xóa thành công' })
  async remove(@Param('id') id: string, @CurrentUser() user: User) {
    return this.projectsService.remove(id, user.id)
  }
}
