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
  UseInterceptors,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiBody, ApiConsumes } from '@nestjs/swagger'
import { memoryStorage } from 'multer'
import { User, UserRole } from '@prisma/client'
import { DoorVariantsService } from './door-variants.service'
import { CreateDoorVariantDto } from './dto/create-door-variant.dto'
import { UpdateDoorVariantDto } from './dto/update-door-variant.dto'
import { FilterDoorVariantDto } from './dto/filter-door-variant.dto'
import { DoorVariantResponseDto } from './dto/door-variant-response.dto'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { Roles } from '../../common/decorators/roles.decorator'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { QcEvidenceFile } from '../qc/qc-evidence-storage.service'

const imageInterceptor = () =>
  FileInterceptor('image', {
    storage: memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  })

const variantBodyProperties = {
  variantKey: { type: 'string', example: 'WIN_1P_IN-LEFT_TRANSOM_FIX' },
  name: { type: 'string', example: 'Cửa sổ 1 cánh mở vào trong bên trái, phía trên chia ô Fix' },
  ruleDescription: { type: 'string' },
  surveyorFormGuide: { type: 'string' },
  requiresMullionDimension: { type: 'boolean', example: true },
  components: {
    type: 'string',
    example: '[{"position":"TOP","doorType":"FIXED_WINDOW"},{"position":"BOTTOM","doorType":"CASEMENT_WINDOW"}]',
    description: 'Chuỗi JSON của mảng components',
  },
  isActive: { type: 'boolean', example: true },
  image: {
    type: 'string',
    format: 'binary',
    description: 'Ảnh minh họa (JPEG/PNG/WebP, tối đa 10MB). Không bắt buộc.',
  },
}

@ApiTags('Master Data: Quy Tắc & Biến Thể Cửa (Door Variants)')
@Controller('door-variants')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class DoorVariantsController {
  constructor(private readonly doorVariantsService: DoorVariantsService) {}

  @Post()
  @Roles(UserRole.SHOP_OWNER)
  @UseInterceptors(imageInterceptor())
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['variantKey', 'name', 'ruleDescription', 'requiresMullionDimension'],
      properties: variantBodyProperties,
    },
  })
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Tạo mới một quy tắc biến thể cửa (kèm ảnh minh họa)',
    description: `
Gửi **multipart/form-data**. File ảnh nằm ở field \`image\` (không bắt buộc), backend tự upload lên S3/B2.

### QUY TẮC RÀNG BUỘC KHI TẠO BIẾN THỂ:
1. **Đã bỏ trường \`doorType\` ở cấp root**: Toàn bộ chủng loại cửa được xác định tường minh qua mảng \`components\`.
2. **Khi \`requiresMullionDimension: true\` (Cửa chia đố)**:
   - Bắt buộc phải truyền \`components\` (chuỗi JSON của mảng).
   - Phải có **ít nhất 2 object con** đại diện cho các khoang (VD: TOP + BOTTOM hoặc LEFT + RIGHT, trừ trường hợp vách lưới GRID).
3. **Khi \`requiresMullionDimension: false\` (Cửa đơn)**:
   - Không cần truyền \`components\` (hệ thống tự động sinh 1 khoang \`SINGLE\`) hoặc truyền đúng 1 object \`SINGLE\`.
    `,
  })
  @ApiResponse({ status: 201, description: 'Tạo quy tắc thành công (response có imageKey và imageUrl)' })
  async create(
    @Body() dto: CreateDoorVariantDto,
    @UploadedFile() image: QcEvidenceFile | undefined,
    @CurrentUser() user: User,
  ) {
    return this.doorVariantsService.create(dto, image, user.id)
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
  @UseInterceptors(imageInterceptor())
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        ...variantBodyProperties,
        removeImage: { type: 'boolean', description: 'true = xóa ảnh hiện tại (bị bỏ qua nếu có gửi file image mới)' },
      },
    },
  })
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Cập nhật thông tin quy tắc biến thể (kèm ảnh minh họa)',
    description:
      'Gửi **multipart/form-data**. Cho phép chỉnh sửa tên, mô tả rule đo, yêu cầu đo đố, bật/tắt isActive. Gửi file `image` để thay ảnh (ảnh cũ trên S3 tự bị xóa), gửi `removeImage=true` để xóa ảnh. Không gửi cả hai thì giữ nguyên ảnh hiện tại.',
  })
  @ApiResponse({ status: 200, description: 'Cập nhật thành công' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateDoorVariantDto,
    @UploadedFile() image: QcEvidenceFile | undefined,
    @CurrentUser() user: User,
  ) {
    return this.doorVariantsService.update(id, dto, image, user.id)
  }

  @Delete(':id')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Xóa quy tắc biến thể',
    description:
      'Chỉ xóa cứng khi không có bộ cửa nào trong bất kỳ project nào đang được gán quy tắc biến thể này. Nếu còn bộ cửa tham chiếu, API trả 409 Conflict và không xóa hoặc vô hiệu hóa quy tắc. Ảnh minh họa trên S3 được xóa cùng.',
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
