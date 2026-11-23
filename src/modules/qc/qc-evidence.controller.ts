import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  forwardRef,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger'
import { memoryStorage } from 'multer'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { Roles } from '../../common/decorators/roles.decorator'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { User, UserRole } from '@prisma/client'
import { ProjectsService } from '../projects/projects.service'
import { QcEvidenceCategory } from './dto/qc-evidence-category.enum'
import { UploadQcEvidenceDto } from './dto/upload-qc-evidence.dto'
import { QcEvidenceStorageService, QcEvidenceFile } from './qc-evidence-storage.service'

@ApiTags('Luồng 3: Sản xuất & QC')
@Controller('projects')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class QcEvidenceController {
  constructor(
    @Inject(forwardRef(() => ProjectsService))
    private readonly projectsService: ProjectsService,
    private readonly evidenceStorage: QcEvidenceStorageService,
  ) {}

  @Post(':id/qc/evidence')
  @Roles(UserRole.QC_INSPECTOR)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: '[QC] Tải ảnh minh chứng trực tiếp lên backend và lưu vào Backblaze B2',
    description:
      'Frontend gửi file ảnh binary qua multipart/form-data; backend kiểm tra định dạng/kích thước rồi upload vào bucket B2 bằng credential phía server. Không gửi URL hoặc credential B2 từ frontend. Response trả object key để gửi trong evidenceKeys của API ghi nhận QC; bucket nên để private.',
  })
  @ApiQuery({ name: 'category', enum: QcEvidenceCategory, required: true })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiResponse({
    status: 201,
    description: 'Ảnh đã được backend lưu vào B2; response trả key và không trả credential.',
    schema: {
      example: {
        key: 'projects/project-uuid/qc/cutting/uuid.jpg',
        contentType: 'image/jpeg',
        size: 245810,
      },
    },
  })
  async uploadEvidence(
    @Param('id') projectId: string,
    @Query() query: UploadQcEvidenceDto,
    @UploadedFile() file: QcEvidenceFile | undefined,
    @CurrentUser() user: User,
  ) {
    if (!file) {
      throw new BadRequestException('Thiếu file ảnh trong multipart field "file".')
    }
    if (query.category === QcEvidenceCategory.CUSTOMER_CONFIRMATION) {
      throw new BadRequestException('Ảnh khách chốt làm phải upload qua API customer-confirmation/evidence.')
    }

    await this.projectsService.getQcEvidenceUploadProject(projectId, query.category)
    return this.evidenceStorage.upload(projectId, query.category, file, user.id)
  }

  @Post(':id/customer-confirmation/evidence')
  @Roles(UserRole.SHOP_OWNER, UserRole.SURVEYOR)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / THỢ ĐO] Upload ảnh khách hàng xác nhận chốt làm project',
    description:
      'Chủ xưởng hoặc thợ đo được phân công có thể upload ảnh qua multipart/form-data field file. Chỉ nhận JPEG, PNG hoặc WebP tối đa 10MB; project phải đang QUOTED. Ảnh được lưu vào danh sách chờ chốt của project. Chủ xưởng xem danh sách này tại GET /projects/{id}/customer-confirmation; khi bấm chốt, backend tự gộp ảnh chờ với ảnh gửi trực tiếp.',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiResponse({ status: 201, description: 'Ảnh xác nhận được lưu vào kho riêng tư; response trả object key.' })
  async uploadCustomerConfirmationEvidence(
    @Param('id') projectId: string,
    @UploadedFile() file: QcEvidenceFile | undefined,
    @CurrentUser() user: User,
  ) {
    if (!file) {
      throw new BadRequestException('Thiếu file ảnh trong multipart field "file".')
    }
    return this.projectsService.uploadCustomerConfirmationEvidence(projectId, file, user.id, user.role)
  }

  @Get(':id/qc/evidence-url')
  @Roles(UserRole.QC_INSPECTOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[QC / CHỦ XƯỞNG] Lấy URL xem ảnh minh chứng có thời hạn',
    description:
      'Bucket B2 để private. Gửi object key trong query; backend chỉ ký URL tải ảnh thuộc project này và URL hết hạn sau 5 phút.',
  })
  @ApiQuery({ name: 'key', required: true, example: 'projects/project-uuid/qc/cutting/uuid.jpg' })
  @ApiResponse({ status: 200, description: 'URL xem ảnh có thời hạn' })
  async getEvidenceUrl(@Param('id') projectId: string, @Query('key') key: string) {
    if (!key) {
      throw new BadRequestException('Thiếu object key của ảnh minh chứng.')
    }
    await this.projectsService.ensureProjectExists(projectId)
    return { url: await this.evidenceStorage.createDownloadUrl(projectId, key), expiresInSeconds: 300 }
  }
}
