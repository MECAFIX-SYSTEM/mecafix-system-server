import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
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
import { GetQcEvidenceUrlQueryDto, UploadQcEvidenceMultipartDto } from './dto/upload-qc-evidence.dto'
import { QcEvidenceStorageService, QcEvidenceFile } from './qc-evidence-storage.service'

@ApiTags('Module QC: Bằng chứng kiểm định (Evidence)')
@Controller('qc/evidence')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class QcController {
  constructor(
    @Inject(forwardRef(() => ProjectsService))
    private readonly projectsService: ProjectsService,
    private readonly evidenceStorage: QcEvidenceStorageService,
  ) {}

  @Post('upload')
  @Roles(UserRole.QC_INSPECTOR, UserRole.ON_SITE_INSTALLER, UserRole.WORKSHOP_FABRICATOR, UserRole.SHOP_OWNER)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: '[Module QC] Tải ảnh minh chứng trực tiếp lên Backblaze B2',
    description:
      'Endpoint độc lập thuộc Module QC. Nhận file ảnh qua multipart/form-data cùng projectId và category. Cho phép các role QC_INSPECTOR, ON_SITE_INSTALLER, WORKSHOP_FABRICATOR, SHOP_OWNER upload ảnh kiểm định theo từng công đoạn.',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'projectId', 'category'],
      properties: {
        file: { type: 'string', format: 'binary', description: 'File ảnh JPEG, PNG, WebP (tối đa 10MB)' },
        projectId: { type: 'string', format: 'uuid', description: 'ID của dự án' },
        category: {
          type: 'string',
          enum: Object.values(QcEvidenceCategory),
          description: 'Hạng mục QC (cutting, frame, glass, on-site-installation, final-handover)',
          example: QcEvidenceCategory.ON_SITE_INSTALLATION,
        },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description: 'Ảnh đã được backend lưu vào B2; response trả key và không trả credential.',
    schema: {
      example: {
        key: 'projects/project-uuid/qc/on-site-installation/uuid.jpg',
        contentType: 'image/jpeg',
        size: 245810,
      },
    },
  })
  async upload(
    @UploadedFile() file: QcEvidenceFile | undefined,
    @Body() body: UploadQcEvidenceMultipartDto,
    @Query() query: Partial<UploadQcEvidenceMultipartDto>,
    @CurrentUser() user: User,
  ) {
    if (!file) {
      throw new BadRequestException('Thiếu file ảnh trong multipart field "file".')
    }

    const projectId = body.projectId || query.projectId
    const category = body.category || query.category

    if (!projectId) {
      throw new BadRequestException('Thiếu projectId.')
    }
    if (!category) {
      throw new BadRequestException('Thiếu category.')
    }

    await this.projectsService.getQcEvidenceUploadProject(projectId, category)
    return this.evidenceStorage.upload(projectId, category, file, user.id)
  }

  @Get('url')
  @Roles(UserRole.QC_INSPECTOR, UserRole.ON_SITE_INSTALLER, UserRole.WORKSHOP_FABRICATOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[Module QC] Lấy URL có thời hạn để xem ảnh minh chứng từ Backblaze B2',
    description:
      'Gửi projectId và object key trong query params; backend xác thực và trả presigned URL xem ảnh có thời hạn 5 phút (300 giây).',
  })
  @ApiQuery({ name: 'projectId', required: true, example: 'project-uuid' })
  @ApiQuery({ name: 'key', required: true, example: 'projects/project-uuid/qc/on-site-installation/uuid.jpg' })
  @ApiResponse({ status: 200, description: 'Presigned URL xem ảnh có thời hạn 5 phút' })
  async getUrl(@Query() query: GetQcEvidenceUrlQueryDto) {
    await this.projectsService.ensureProjectExists(query.projectId)
    return {
      url: await this.evidenceStorage.createDownloadUrl(query.projectId, query.key),
      expiresInSeconds: 300,
    }
  }
}
