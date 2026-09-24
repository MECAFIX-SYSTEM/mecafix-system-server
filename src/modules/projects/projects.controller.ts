import { Controller, Get, Post, Patch, Body, Param, Query, UseGuards } from '@nestjs/common'
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiQuery } from '@nestjs/swagger'
import { ProjectsService } from './projects.service'
import { CreateProjectDto } from './dto/create-project.dto'
import { ApproveTechnicalDto } from './dto/approve-technical.dto'
import { ProjectResponseDto } from './dto/project-response.dto'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { Roles } from '../../common/decorators/roles.decorator'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { ProjectStatus, User, UserRole } from '@prisma/client'

@ApiTags('3. Luồng 1: Giám sát Hồ sơ Công trình (Projects)')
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
    description: 'Tất cả các bộ phận (Thợ đo, Thợ xưởng, QC, Thợ lắp) đều có thể xem để nắm tiến độ.',
  })
  @ApiQuery({ name: 'status', enum: ProjectStatus, required: false })
  @ApiResponse({ status: 200, type: [ProjectResponseDto] })
  async findAll(@Query('status') status?: ProjectStatus) {
    return this.projectsService.findAll(status)
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Xem chi tiết công trình & danh sách các bộ cửa',
    description: 'Hiển thị mã công trình, địa chỉ và danh sách bộ cửa D1, D2... cùng tiến độ kỹ thuật.',
  })
  @ApiResponse({ status: 200, type: ProjectResponseDto })
  async findOne(@Param('id') id: string) {
    return this.projectsService.findOne(id)
  }

  @Patch(':id/approve-technical')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / KỸ THUẬT TRƯỞNG] Duyệt hồ sơ kỹ thuật & Phát lệnh sản xuất',
    description:
      'Chốt chặn kỹ thuật: Sau khi thợ đo nhập đủ kích thước cửa, Chủ xưởng kiểm tra và bấm duyệt để công trình chính thức chuyển sang giai đoạn sản xuất (PRODUCTION_CONFIRMED).',
  })
  @ApiResponse({ status: 200, type: ProjectResponseDto })
  @ApiResponse({ status: 400, description: 'Công trình chưa có bộ cửa nào' })
  async approveTechnical(@Param('id') id: string, @Body() dto: ApproveTechnicalDto, @CurrentUser() user: User) {
    return this.projectsService.approveTechnical(id, dto, user.id)
  }

  @Patch(':id/status')
  @Roles(UserRole.SHOP_OWNER, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: 'Chuyển trạng thái tiến độ công trình (FSM Gatekeeper)',
    description:
      'Kiểm soát chặt chẽ: Muốn xuất xưởng phải có QC Xưởng Pass, muốn bàn giao phải có QC Hiện trường Pass.',
  })
  @ApiResponse({ status: 200, type: ProjectResponseDto })
  async updateStatus(@Param('id') id: string, @Body('status') status: ProjectStatus, @CurrentUser() user: User) {
    return this.projectsService.updateStatus(id, status, user.role, user.id)
  }
}
