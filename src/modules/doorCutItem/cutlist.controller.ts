/**
 * cutlist.controller.ts - API CẮT NHÔM
 *
 * Việc tối ưu chạy TỰ ĐỘNG khi chốt đơn (QUOTED -> PRODUCTION_CONFIRMED, xem CutListService.confirmProduction),
 * nên controller này không còn API "chạy tối ưu" thủ công.
 *
 * Đường dẫn gốc: /api/v1/projects/:projectId/cut-list (prefix api/v1 đặt ở main.ts)
 *   GET   ...                  Danh sách loại cây cần cắt      (SHOP_OWNER, WORKSHOP_FABRICATOR)
 *   GET   .../:ruleId          Chi tiết sơ đồ cắt 1 loại cây   (SHOP_OWNER, WORKSHOP_FABRICATOR)
 *   PATCH .../:ruleId/trim     Thợ cắt nhập phần méo, chạy lại (WORKSHOP_FABRICATOR)
 */
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Type, UseGuards } from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiBody,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  getSchemaPath,
} from '@nestjs/swagger'
import { User, UserRole } from '@prisma/client'
import { CutListService } from './cutlist.service'
import { AdjustTrimDto } from './dto/adjust-trim.dto'
import { CutListPlanDetailEnvelopeDto, CutListPlanListEnvelopeDto } from './dto/cut-list-response.dto'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { Roles } from '../../common/decorators/roles.decorator'
import { CurrentUser } from '../../common/decorators/current-user.decorator'

// ---------------------------------------------------------------------------
// Dữ liệu mẫu chỉ phục vụ hiển thị Swagger (không ảnh hưởng logic chạy thật)
// ---------------------------------------------------------------------------
const SAMPLE_PROJECT_ID = 'f0e1d2c3-b4a5-6978-8695-a4b3c2d1e0f9'
const SAMPLE_RULE_ID = 'b2c3d4e5-f6a7-8b9c-0d1e-2f3a4b5c6d7e'
const SAMPLE_TIME = '2026-10-20T08:30:00.000Z'
const BASE_PATH = `/api/v1/projects/${SAMPLE_PROJECT_ID}/cut-list`

/**
 * Ví dụ lấy từ kết quả chạy thật: cây 5800mm, 6 thanh (2200, 2200, 1400, 1400, 1000, 600), góc cắt 45°
 * (hao lưỡi cưa 4,2mm/thanh), không méo. Ra 2 cây, hao hụt 2800/11600 = 24,14%.
 */
const cut = (length: number, pieceLabel: string) => ({
  length,
  pieceLabel,
  cutAngleLeft: 45,
  cutAngleRight: 45,
  lossMm: 4.2,
})

const SAMPLE_SUMMARY = {
  id: 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d',
  projectId: SAMPLE_PROJECT_ID,
  ruleId: SAMPLE_RULE_ID,
  profileCode: 'C3303',
  profileName: 'Cánh cửa đi mở trong',
  totalStockBars: 2,
  wastePercentage: 24.14,
  kerfMm: 3,
  trimMm: 0,
  updatedAt: SAMPLE_TIME,
}

const SAMPLE_PLAN = {
  ...SAMPLE_SUMMARY,
  cuttingPatterns: [
    {
      barIndex: 1,
      stockLength: 5800,
      trimMm: 0,
      kerfLossMm: 16.8,
      offcutMm: 183.2,
      waste: 200,
      cuts: [cut(2200, 'D01-CĐ'), cut(1400, 'D01-CN'), cut(1400, 'D02-CN'), cut(600, 'D03-CĐ')],
    },
    {
      barIndex: 2,
      stockLength: 5800,
      trimMm: 0,
      kerfLossMm: 8.4,
      offcutMm: 2591.6,
      waste: 2600,
      cuts: [cut(2200, 'D02-CĐ'), cut(1000, 'D03-CN')],
    },
  ],
  createdAt: SAMPLE_TIME,
}

/** Schema thành công: allOf giữ tab "Schema", example hiện dữ liệu thật cho FE xem */
const successSchema = (model: Type<unknown>, example: unknown) => ({
  allOf: [{ $ref: getSchemaPath(model) }],
  example,
})
/** Ví dụ lỗi theo đúng format HttpExceptionFilter (success, statusCode, message, timestamp, path) */
const errorSchema = (statusCode: number, message: string | string[], path: string) => ({
  example: { success: false, statusCode, message, timestamp: SAMPLE_TIME, path },
})

const FORBIDDEN_MESSAGE = 'Tài khoản không đủ quyền thực hiện hành động này'
const PROJECT_NOT_FOUND = 'Không tìm thấy dự án'
const PLAN_NOT_FOUND = 'Loại cây này chưa có sơ đồ cắt'

@ApiTags('Luồng 2: Cắt nhôm (Cut List)')
@ApiExtraModels(CutListPlanListEnvelopeDto, CutListPlanDetailEnvelopeDto) // đăng ký để getSchemaPath tham chiếu được
@Controller('projects/:projectId/cut-list')
@UseGuards(JwtAuthGuard, RolesGuard) // JwtAuthGuard: bắt buộc đăng nhập. RolesGuard: kiểm tra @Roles bên dưới
@ApiBearerAuth('JWT-auth')
@ApiUnauthorizedResponse({
  description: 'Chưa đăng nhập, token sai/hết hạn hoặc tài khoản đã bị khóa',
  schema: errorSchema(401, 'Unauthorized', BASE_PATH),
})
export class CutListController {
  constructor(private readonly cutListService: CutListService) {}

  // -------------------------------------------------------------------------
  // GET /projects/:projectId/cut-list  -  Danh sách loại cây cần cắt
  // -------------------------------------------------------------------------
  @Get()
  @Roles(UserRole.SHOP_OWNER, UserRole.WORKSHOP_FABRICATOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / THỢ CẮT] Danh sách các loại cây nhôm cần cắt của dự án',
    description: `
Sơ đồ cắt được hệ thống **tự tạo khi chốt đơn** (QUOTED → PRODUCTION_CONFIRMED).
API này trả danh sách loại cây (khung bao, cánh...) cần cắt, **không kèm** \`cuttingPatterns\` cho nhẹ.
Lấy \`ruleId\` từ đây để gọi API chi tiết hoặc API nhập phần méo.

### Response 200
\`{ success: true, data: [...] }\`, sắp xếp theo \`profileCode\`. Mỗi phần tử gồm:
- \`totalStockBars\`: số cây nguyên cần xuất kho. \`wastePercentage\`: % hao hụt.
- \`kerfMm\`: bề dày lưỡi cưa đã dùng. \`trimMm\`: phần méo thợ cắt đã nhập (0 nếu chưa nhập).

Dự án chưa chốt sản xuất thì \`data = []\` (vẫn là 200, **không phải 404**).
    `,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiResponse({
    status: 200,
    description: 'Danh sách loại cây cần cắt (có thể là mảng rỗng)',
    schema: successSchema(CutListPlanListEnvelopeDto, { success: true, data: [SAMPLE_SUMMARY] }),
  })
  @ApiResponse({
    status: 400,
    description: 'projectId không phải UUID hợp lệ',
    schema: errorSchema(400, 'Validation failed (uuid is expected)', '/api/v1/projects/abc/cut-list'),
  })
  @ApiForbiddenResponse({
    description: 'Tài khoản không phải SHOP_OWNER hoặc WORKSHOP_FABRICATOR',
    schema: errorSchema(403, FORBIDDEN_MESSAGE, BASE_PATH),
  })
  @ApiResponse({
    status: 404,
    description: PROJECT_NOT_FOUND,
    schema: errorSchema(404, PROJECT_NOT_FOUND, BASE_PATH),
  })
  findByProject(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.cutListService.findByProject(projectId)
  }

  // -------------------------------------------------------------------------
  // GET /projects/:projectId/cut-list/:ruleId  -  Chi tiết 1 loại cây
  // -------------------------------------------------------------------------
  @Get(':ruleId')
  @Roles(UserRole.SHOP_OWNER, UserRole.WORKSHOP_FABRICATOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / THỢ CẮT] Chi tiết sơ đồ cắt của 1 loại cây nhôm',
    description: `
Thợ đứng máy cắt dùng API này để xem cây nào cắt những thanh nào.

### Response 200
\`{ success: true, data: {...} }\`. Ngoài các field như API danh sách còn có \`cuttingPatterns[]\`:
từng cây gồm \`barIndex\`, \`stockLength\`, \`trimMm\`, \`kerfLossMm\` (hao lưỡi cưa),
\`offcutMm\` (đoạn dư cuối cây), \`waste\` (= trimMm + kerfLossMm + offcutMm) và \`cuts[]\`
(\`length\`, \`pieceLabel\`, \`cutAngleLeft\`, \`cutAngleRight\`, \`lossMm\`).
    `,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiParam({ name: 'ruleId', description: 'ID loại cây (UUID), lấy từ API danh sách' })
  @ApiResponse({
    status: 200,
    description: 'Sơ đồ cắt của loại cây',
    schema: successSchema(CutListPlanDetailEnvelopeDto, { success: true, data: SAMPLE_PLAN }),
  })
  @ApiResponse({
    status: 400,
    description: 'projectId hoặc ruleId không phải UUID hợp lệ',
    schema: errorSchema(400, 'Validation failed (uuid is expected)', `${BASE_PATH}/abc`),
  })
  @ApiForbiddenResponse({
    description: 'Tài khoản không phải SHOP_OWNER hoặc WORKSHOP_FABRICATOR',
    schema: errorSchema(403, FORBIDDEN_MESSAGE, `${BASE_PATH}/${SAMPLE_RULE_ID}`),
  })
  @ApiResponse({
    status: 404,
    description: 'Không tìm thấy dự án, hoặc loại cây này chưa có sơ đồ cắt',
    schema: errorSchema(404, PLAN_NOT_FOUND, `${BASE_PATH}/${SAMPLE_RULE_ID}`),
  })
  findOne(@Param('projectId', ParseUUIDPipe) projectId: string, @Param('ruleId', ParseUUIDPipe) ruleId: string) {
    return this.cutListService.findOne(projectId, ruleId)
  }

  // -------------------------------------------------------------------------
  // PATCH /projects/:projectId/cut-list/:ruleId/trim  -  Thợ cắt nhập phần méo
  // -------------------------------------------------------------------------
  @Patch(':ruleId/trim')
  @Roles(UserRole.WORKSHOP_FABRICATOR) // chỉ thợ cắt nhập số méo
  @ApiOperation({
    summary: '[THỢ CẮT] Nhập phần méo của cây nhôm, hệ thống chạy lại sơ đồ cắt loại cây đó',
    description: `
Nhôm nhập về bị méo đầu, thợ cắt tỉa bỏ rồi nhập số mm đã bỏ (\`trimMm\`).
Hệ thống lấy **chiều dài chuẩn** (\`standardLengthMm\`, 5800) **trừ \`trimMm\`**, rồi chạy lại thuật toán
**chỉ cho loại cây này** (các loại cây khác giữ nguyên). Nhập \`0\` để quay về cây thẳng.

> \`trimMm\` áp dụng cho **mọi cây** của loại này trong dự án (xem như cả lô cùng méo).

### Điều kiện
- Dự án đang ở \`PRODUCTION_CONFIRMED\` hoặc \`MANUFACTURING\`.
- Loại cây này **chưa có thanh nào được cắt** (\`isCut = true\`). Đã cắt rồi thì trả 409.

### Response 200
\`{ success: true, data: {...} }\`: sơ đồ cắt mới của loại cây, \`trimMm\` đã cập nhật.
    `,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiParam({ name: 'ruleId', description: 'ID loại cây (UUID), lấy từ API danh sách' })
  @ApiBody({
    type: AdjustTrimDto,
    examples: {
      'Cây méo, tỉa bỏ 50mm': { value: { trimMm: 50 } },
      'Cây thẳng (hủy phần méo đã nhập)': { value: { trimMm: 0 } },
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Đã chạy lại. Trả về sơ đồ cắt mới của loại cây.',
    schema: successSchema(CutListPlanDetailEnvelopeDto, {
      success: true,
      data: { ...SAMPLE_PLAN, trimMm: 50 },
    }),
  })
  @ApiResponse({
    status: 400,
    description:
      'Dữ liệu không hợp lệ: UUID sai, trimMm ngoài 0-500, dự án chưa ở trạng thái cho phép, hoặc có thanh dài hơn cây khả dụng.',
    schema: errorSchema(
      400,
      'Chỉ nhập phần méo được khi dự án đang chờ sản xuất hoặc đang gia công',
      `${BASE_PATH}/${SAMPLE_RULE_ID}/trim`,
    ),
  })
  @ApiForbiddenResponse({
    description: 'Tài khoản không phải WORKSHOP_FABRICATOR',
    schema: errorSchema(403, FORBIDDEN_MESSAGE, `${BASE_PATH}/${SAMPLE_RULE_ID}/trim`),
  })
  @ApiResponse({
    status: 404,
    description: 'Không tìm thấy dự án, hoặc loại cây này chưa có sơ đồ cắt',
    schema: errorSchema(404, PLAN_NOT_FOUND, `${BASE_PATH}/${SAMPLE_RULE_ID}/trim`),
  })
  @ApiResponse({
    status: 409,
    description: 'Loại cây này đã có thanh được cắt nên không thể chạy lại sơ đồ',
    schema: errorSchema(
      409,
      'Loại cây này đã có thanh được cắt, không thể chạy lại sơ đồ',
      `${BASE_PATH}/${SAMPLE_RULE_ID}/trim`,
    ),
  })
  adjustTrim(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('ruleId', ParseUUIDPipe) ruleId: string,
    @Body() dto: AdjustTrimDto,
    @CurrentUser() user: User, // lấy user từ JWT để ghi AuditLog
  ) {
    return this.cutListService.adjustTrim(projectId, ruleId, dto, user.id)
  }
}
