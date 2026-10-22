/**
 * cutlist.controller.ts - API CẮT NHÔM
 *
 * Việc tối ưu chạy khi chốt đơn (QUOTED -> PRODUCTION_CONFIRMED) qua POST .../confirm-production
 * (xem CutListService.confirmProduction). Không có API "chạy tối ưu" thủ công riêng.
 *
 * Đường dẫn gốc: /api/v1/projects/:projectId/cut-list (prefix api/v1 đặt ở main.ts)
 *   POST  .../confirm-production Chốt sản xuất: tối ưu + QUOTED -> PRODUCTION_CONFIRMED (SHOP_OWNER)
 *   POST  .../rebuild            Tạo bù sơ đồ cho dự án đã chốt mà chưa có sơ đồ        (SHOP_OWNER)
 *   GET   ...                  Danh sách loại cây cần cắt      (SHOP_OWNER, WORKSHOP_FABRICATOR, QC_INSPECTOR)
 *   GET   .../:ruleId          Chi tiết sơ đồ cắt 1 loại cây   (SHOP_OWNER, WORKSHOP_FABRICATOR, QC_INSPECTOR)
 *   PATCH .../:ruleId/trim     Thợ cắt nhập phần méo, chạy lại (WORKSHOP_FABRICATOR)
 */
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Type, UseGuards } from '@nestjs/common'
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
 * Ví dụ lấy từ kết quả chạy thật: cây 5800mm, 6 thanh (2200, 2200, 1400, 1400, 1000, 600), góc cắt 45° hai đầu
 * (mỗi đầu 45° hao 4,2mm nên mỗi thanh hao 8,4mm), không méo. Ra 2 cây, hao hụt 2800/11600 = 24,14%.
 */
const cut = (length: number, pieceLabel: string) => ({
  length,
  pieceLabel,
  cutAngleLeft: 45,
  cutAngleRight: 45,
  lossMm: 8.4,
})

/** Dựng 1 phần tử danh sách mẫu, các field chung giữ nguyên cho gọn */
const summary = (o: {
  id: string
  ruleId?: string
  profileCode: string
  profileName: string
  doorType: string
  role: string
  supportedSwing: string
  totalPieces: number
  cutSequence: number
  totalStockBars: number
  wastePercentage: number
}) => ({
  projectId: SAMPLE_PROJECT_ID,
  ruleId: SAMPLE_RULE_ID,
  isPreview: false,
  kerfMm: 3,
  trimMm: 0,
  pieceAllowanceMm: 0,
  updatedAt: SAMPLE_TIME,
  ...o,
})

/** Dự án mẫu có cửa đi + cửa sổ + ô fix: đúng thứ tự cửa đi (khung -> cánh), cửa sổ (khung -> cánh), ô fix (khung) */
const SAMPLE_LIST = [
  summary({
    id: 'a1b2c3d4-0001-7a8b-9c0d-1e2f3a4b5c6d',
    profileCode: 'C3328',
    profileName: 'Khung bao cửa đi mở quay hệ 65',
    doorType: 'CASEMENT_DOOR',
    role: 'FRAME',
    supportedSwing: 'NONE',
    totalPieces: 9,
    cutSequence: 1,
    totalStockBars: 2,
    wastePercentage: 18.3,
  }),
  summary({
    id: 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d',
    profileCode: 'C3303',
    profileName: 'Cánh cửa đi mở trong',
    doorType: 'CASEMENT_DOOR',
    role: 'SASH',
    supportedSwing: 'IN',
    totalPieces: 6,
    cutSequence: 2,
    totalStockBars: 2,
    wastePercentage: 24.14,
  }),
  summary({
    id: 'a1b2c3d4-0003-7a8b-9c0d-1e2f3a4b5c6d',
    profileCode: 'C3318',
    profileName: 'Khung bao cửa sổ mở quay/hất',
    doorType: 'CASEMENT_WINDOW',
    role: 'FRAME',
    supportedSwing: 'NONE',
    totalPieces: 8,
    cutSequence: 3,
    totalStockBars: 2,
    wastePercentage: 12.5,
  }),
  summary({
    id: 'a1b2c3d4-0004-7a8b-9c0d-1e2f3a4b5c6d',
    profileCode: 'C3202',
    profileName: 'Cánh cửa sổ mở quay/hất',
    doorType: 'CASEMENT_WINDOW',
    role: 'SASH',
    supportedSwing: 'OUT',
    totalPieces: 4,
    cutSequence: 4,
    totalStockBars: 1,
    wastePercentage: 30.2,
  }),
  summary({
    id: 'a1b2c3d4-0005-7a8b-9c0d-1e2f3a4b5c6d',
    profileCode: 'C3330',
    profileName: 'Khung bao ô fix',
    doorType: 'FIXED_WINDOW',
    role: 'FRAME',
    supportedSwing: 'NONE',
    totalPieces: 4,
    cutSequence: 5,
    totalStockBars: 1,
    wastePercentage: 22.1,
  }),
]

const SAMPLE_SUMMARY = SAMPLE_LIST[1]

const SAMPLE_PLAN = {
  ...SAMPLE_SUMMARY,
  cuttingPatterns: [
    {
      barIndex: 1,
      stockLength: 5800,
      trimMm: 0,
      kerfLossMm: 33.6,
      offcutMm: 166.4,
      waste: 200,
      cuts: [cut(2200, 'D01-CĐ'), cut(1400, 'D01-CN'), cut(1400, 'D02-CN'), cut(600, 'D03-CĐ')],
    },
    {
      barIndex: 2,
      stockLength: 5800,
      trimMm: 0,
      kerfLossMm: 16.8,
      offcutMm: 2583.2,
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
  // POST /projects/:projectId/cut-list/confirm-production  -  Chốt sản xuất
  // -------------------------------------------------------------------------
  @Post('confirm-production')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Chốt sản xuất: tối ưu cắt nhôm rồi chuyển QUOTED → PRODUCTION_CONFIRMED',
    description: `
Bước chốt đơn của chủ xưởng. Hệ thống làm **3 việc trong 1 transaction** (lỗi ở bất kỳ bước nào thì không có gì bị đổi):
1. Gom chi tiết cắt (\`DoorCutItem\`) của dự án, chạy thuật toán tối ưu **riêng cho từng loại cây** và lưu sơ đồ cắt.
2. Đổi trạng thái dự án \`QUOTED\` → \`PRODUCTION_CONFIRMED\`.
3. Ghi \`AuditLog\` (\`CONFIRM_PRODUCTION\`).

### Hao phí lưỡi cưa
Hao phí của 1 thanh = hao đầu trái + hao đầu phải. Đầu cắt 90° hao **3mm**, đầu cắt 45° hao **4,2mm** (3 + 1,2).
- Khung bao đứng cửa đi (1 đầu 45°, 1 đầu 90°): **7,2mm**.
- Khung bao cửa sổ, ô fix, cánh và khung bao ngang cửa đi (2 đầu 45°): **8,4mm**.

### Điều kiện
- Dự án đang ở \`QUOTED\`. Dự án ở trạng thái khác trả 400.
- Dự án đã có chi tiết cắt nhôm (do luồng bản vẽ 2D sinh ra). Chưa có thì trả 400.

### Response 201
\`{ success: true, data: [...] }\`: danh sách loại cây cần cắt, **cùng cấu trúc và thứ tự** với \`GET /projects/{projectId}/cut-list\`
(cửa đi → cửa sổ → ô fix, khung bao trước cánh sau). FE có thể dùng luôn, không cần gọi lại GET.

> Trước khi chốt, \`GET /cut-list\` đã cho xem trước kết quả (\`isPreview = true\`). Sau khi chốt, kết quả giống hệt nhưng được lưu (\`isPreview = false\`).
> Chỉ gọi được **1 lần** cho mỗi dự án vì sau đó trạng thái không còn là \`QUOTED\`. Gọi lần 2 trả 400.
    `,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiResponse({
    status: 201,
    description: 'Đã chốt sản xuất. Trả danh sách loại cây cần cắt, đã sắp theo thứ tự cắt.',
    schema: successSchema(CutListPlanListEnvelopeDto, { success: true, data: SAMPLE_LIST }),
  })
  @ApiResponse({
    status: 400,
    description:
      'UUID sai, dự án không ở trạng thái QUOTED, dự án chưa có chi tiết cắt nhôm, hoặc có thanh dài hơn cây nhôm.',
    schema: errorSchema(
      400,
      'Chỉ chốt sản xuất được khi dự án đang ở trạng thái QUOTED',
      `${BASE_PATH}/confirm-production`,
    ),
  })
  @ApiForbiddenResponse({
    description: 'Tài khoản không phải SHOP_OWNER',
    schema: errorSchema(403, FORBIDDEN_MESSAGE, `${BASE_PATH}/confirm-production`),
  })
  @ApiResponse({
    status: 404,
    description: PROJECT_NOT_FOUND,
    schema: errorSchema(404, PROJECT_NOT_FOUND, `${BASE_PATH}/confirm-production`),
  })
  @ApiResponse({
    status: 409,
    description: 'Trạng thái dự án vừa bị người khác thay đổi (bấm chốt cùng lúc)',
    schema: errorSchema(
      409,
      'Trạng thái dự án vừa thay đổi, hãy tải lại và thử lại',
      `${BASE_PATH}/confirm-production`,
    ),
  })
  confirmProduction(@Param('projectId', ParseUUIDPipe) projectId: string, @CurrentUser() user: User) {
    return this.cutListService.confirmProduction(projectId, user.id)
  }

  // -------------------------------------------------------------------------
  // POST /projects/:projectId/cut-list/rebuild  -  Tạo bù sơ đồ cắt
  // -------------------------------------------------------------------------
  @Post('rebuild')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Tạo bù / tạo lại sơ đồ cắt cho dự án đã chốt sản xuất',
    description: `
Dùng khi dự án **đã qua bước chốt đơn nhưng chưa có sơ đồ cắt** (\`GET /cut-list\` trả \`data = []\`),
hoặc cần chạy lại từ đầu sau khi chi tiết cắt thay đổi. **Không đổi trạng thái dự án.**

### Điều kiện
- Dự án đang ở \`PRODUCTION_CONFIRMED\` hoặc \`MANUFACTURING\`. Dự án \`QUOTED\` thì dùng \`POST /cut-list/confirm-production\`.
- Chưa có thanh nào được cắt (\`isCut = true\`). Đã cắt rồi trả 409.
- Dự án phải có chi tiết cắt nhôm, nếu không trả 400.

### Lưu ý
- Sơ đồ cũ bị **ghi đè**. Phần méo (\`trimMm\`) đã nhập của mọi loại cây bị **đặt lại về 0**, thợ cắt cần nhập lại nếu nhôm vẫn méo.
- FE nên hỏi xác nhận trước khi gọi.

### Response 201
\`{ success: true, data: [...] }\`: danh sách loại cây, cùng cấu trúc và thứ tự với \`GET /cut-list\`.
    `,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiResponse({
    status: 201,
    description: 'Đã tạo lại sơ đồ. Trả danh sách loại cây cần cắt, đã sắp theo thứ tự cắt.',
    schema: successSchema(CutListPlanListEnvelopeDto, { success: true, data: SAMPLE_LIST }),
  })
  @ApiResponse({
    status: 400,
    description: 'UUID sai, dự án không ở PRODUCTION_CONFIRMED / MANUFACTURING, hoặc dự án chưa có chi tiết cắt nhôm.',
    schema: errorSchema(
      400,
      'Chỉ tạo lại sơ đồ được khi dự án ở PRODUCTION_CONFIRMED hoặc MANUFACTURING. Dự án QUOTED hãy dùng API chốt sản xuất',
      `${BASE_PATH}/rebuild`,
    ),
  })
  @ApiForbiddenResponse({
    description: 'Tài khoản không phải SHOP_OWNER',
    schema: errorSchema(403, FORBIDDEN_MESSAGE, `${BASE_PATH}/rebuild`),
  })
  @ApiResponse({
    status: 404,
    description: PROJECT_NOT_FOUND,
    schema: errorSchema(404, PROJECT_NOT_FOUND, `${BASE_PATH}/rebuild`),
  })
  @ApiResponse({
    status: 409,
    description: 'Dự án đã có thanh được cắt nên không thể tạo lại sơ đồ',
    schema: errorSchema(409, 'Dự án đã có thanh được cắt, không thể tạo lại sơ đồ', `${BASE_PATH}/rebuild`),
  })
  rebuild(@Param('projectId', ParseUUIDPipe) projectId: string, @CurrentUser() user: User) {
    return this.cutListService.rebuildPlan(projectId, user.id)
  }

  // -------------------------------------------------------------------------
  // GET /projects/:projectId/cut-list  -  Danh sách loại cây cần cắt
  // -------------------------------------------------------------------------
  @Get()
  @Roles(UserRole.SHOP_OWNER, UserRole.WORKSHOP_FABRICATOR, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / THỢ CẮT / QC] Danh sách các loại cây nhôm cần cắt của dự án',
    description: `
Sơ đồ cắt được hệ thống **tự tạo khi chốt đơn** (QUOTED → PRODUCTION_CONFIRMED).
API này trả danh sách loại cây (khung bao, cánh...) cần cắt, **không kèm** \`cuttingPatterns\` cho nhẹ.
Lấy \`ruleId\` từ đây để gọi API chi tiết hoặc API nhập phần méo.

### Thứ tự trong danh sách (FE KHÔNG cần tự sắp xếp, cứ render theo thứ tự trả về)
1. **Loại cửa**: cửa đi (\`CASEMENT_DOOR\`) → cửa sổ (\`CASEMENT_WINDOW\`) → ô fix (\`FIXED_WINDOW\`)
2. Trong mỗi loại cửa: **khung bao (\`FRAME\`) trước, cánh (\`SASH\`) sau**
3. Cuối cùng theo mã cây \`profileCode\`

\`cutSequence\` (1, 2, 3...) chính là thứ tự đó, FE có thể hiện thành số thứ tự "Bước cắt".
Muốn gom nhóm hiển thị (VD tiêu đề "Cửa đi", "Cửa sổ", "Ô fix") thì group theo \`doorType\`.

> **Ô fix chỉ có khung bao**: loại cây \`doorType = FIXED_WINDOW\` luôn có \`role = FRAME\`, không có dòng \`SASH\`.

### Response 200
\`{ success: true, data: [...] }\`. Mỗi phần tử gồm:
- \`profileCode\`, \`profileName\`: **mã cây nhôm cần lấy** và tên cây.
- \`doorType\`: \`CASEMENT_DOOR\` (cửa đi) | \`CASEMENT_WINDOW\` (cửa sổ) | \`FIXED_WINDOW\` (ô fix).
- \`role\`: \`FRAME\` (khung bao) | \`SASH\` (cánh).
- \`supportedSwing\`: \`IN\` (mở trong) | \`OUT\` (mở ngoài) | \`NONE\` (dùng chung).
- \`totalPieces\`: tổng số **thanh** cần cắt của loại cây này.
- \`totalStockBars\`: tổng số **cây nguyên** cần xuất kho.
- \`wastePercentage\`: % hao hụt = waste của các cây có đoạn dư **bé hơn** số mong muốn của chủ xưởng ÷ (tổng số cây lấy ra × 5800) × 100.
  Cây dư bằng/hơn số mong muốn là đầu mẩu giữ lại (\`isReusableOffcut = true\`), không tính hao hụt nhưng vẫn nằm trong tổng số cây.
- \`pieceAllowanceMm\`: số dư mong muốn đã dùng khi tính (lưu lúc chốt).
- \`kerfMm\`: bề dày lưỡi cưa đã dùng (đầu 90° hao 3mm, đầu 45° hao 4,2mm). \`trimMm\`: phần méo thợ cắt đã nhập (0 nếu chưa nhập).
- \`doorType\`, \`role\`, \`supportedSwing\` có thể là \`null\` nếu loại cây đã bị xóa khỏi danh mục (hiếm gặp), FE nên hiện "Không xác định".

### Dự án chưa chốt sản xuất (QUOTED) → BẢN XEM TRƯỚC
Dự án còn \`QUOTED\` thì API **tính tại chỗ** và trả danh sách như bình thường nhưng:
- \`isPreview = true\`, \`id = null\`, \`updatedAt = null\` (chưa lưu vào DB, chưa đổi trạng thái).
- Cho chủ xưởng xem trước **số cây nhôm cần lấy** và hao hụt trước khi bấm chốt.
- Sau khi gọi \`POST /cut-list/confirm-production\` thì \`isPreview = false\` và sơ đồ được lưu chính thức.
- FE nên hiện nhãn "Tạm tính" khi \`isPreview = true\`. API nhập phần méo chỉ dùng được sau khi chốt.

Trả \`data = []\` (vẫn là 200, **không phải 404**) khi dự án chưa có chi tiết cắt nhôm (chưa sinh từ bản vẽ 2D) hoặc đang \`SURVEYING\`.
    `,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiResponse({
    status: 200,
    description:
      'Danh sách loại cây cần cắt, đã sắp theo thứ tự cắt. Dự án QUOTED trả bản xem trước (isPreview = true). Có thể là mảng rỗng',
    schema: successSchema(CutListPlanListEnvelopeDto, { success: true, data: SAMPLE_LIST }),
  })
  @ApiResponse({
    status: 400,
    description: 'projectId không phải UUID hợp lệ',
    schema: errorSchema(400, 'Validation failed (uuid is expected)', '/api/v1/projects/abc/cut-list'),
  })
  @ApiForbiddenResponse({
    description: 'Tài khoản không phải SHOP_OWNER, WORKSHOP_FABRICATOR hoặc QC_INSPECTOR',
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
  @Roles(UserRole.SHOP_OWNER, UserRole.WORKSHOP_FABRICATOR, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / THỢ CẮT / QC] Chi tiết sơ đồ cắt của 1 loại cây nhôm',
    description: `
Thợ đứng máy cắt dùng API này để xem cây nào cắt những thanh nào. QC dùng để đối chiếu thanh đã cắt với sơ đồ.
Dự án còn \`QUOTED\` thì trả bản xem trước (\`isPreview = true\`, \`id\`/\`createdAt\`/\`updatedAt\` = null).

### Response 200
\`{ success: true, data: {...} }\`. Gồm các field như API danh sách (\`profileCode\`, \`doorType\`, \`role\`,
\`supportedSwing\`, \`totalPieces\`, \`cutSequence\`, \`totalStockBars\`...) và thêm \`cuttingPatterns[]\`.

### Cách hiển thị \`cuttingPatterns[]\`
Mỗi phần tử là **1 cây nhôm nguyên**, thợ lấy lần lượt từ \`barIndex\` = 1 trở đi:
- \`barIndex\`: thứ tự cây. Cây 1 được lấp đầy nhất nên cắt trước.
- \`stockLength\`: chiều dài cây nguyên (mm). \`trimMm\`: đầu cây bỏ đi vì méo.
- \`kerfLossMm\`: hao lưỡi cưa của cả cây (cộng hao 2 đầu của mọi thanh). \`offcutMm\`: đoạn dư cuối cây (có thể tận dụng).
- \`waste\` = \`trimMm\` + \`kerfLossMm\` + \`offcutMm\`.
- \`cuts[]\`: các thanh cắt từ cây này, gồm \`length\`, \`pieceLabel\` (mã viết bút lông),
  \`cutAngleLeft\`, \`cutAngleRight\` (45 = cắt vát, 90 = cắt vuông), \`lossMm\`.

### Cách tính \`lossMm\` (hao lưỡi cưa của 1 thanh = hao đầu trái + hao đầu phải)
- Đầu cắt 90°: **3mm**. Đầu cắt 45°: **4,2mm** (3 + 1,2).
- Khung bao đứng cửa đi (45° + 90°): **7,2mm**.
- Khung bao cửa sổ, ô fix, cánh, khung bao ngang cửa đi (45° + 45°): **8,4mm**.

> Thứ tự trong \`cuts[]\` là thứ tự thanh xuất hiện trong dữ liệu, không sắp theo độ dài.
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
    description: 'Tài khoản không phải SHOP_OWNER, WORKSHOP_FABRICATOR hoặc QC_INSPECTOR',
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
> Chạy lại có thể làm \`totalStockBars\` tăng (VD 2 → 3 cây), FE nên cập nhật lại số cây cần lấy sau khi gọi.

### Điều kiện
- Dự án đang ở \`PRODUCTION_CONFIRMED\` hoặc \`MANUFACTURING\`.
- Loại cây này **chưa có thanh nào được cắt** (\`isCut = true\`). Đã cắt rồi thì trả 409.

### Response 200
\`{ success: true, data: {...} }\`: sơ đồ cắt mới của loại cây (cùng cấu trúc API chi tiết), \`trimMm\` đã cập nhật.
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
