/**
 * cutlist.controller.ts - API CẮT NHÔM
 *
 * Luồng mới:
 *   1. Dự án QUOTED: thợ cắt được giao dự án kiểm tra cây nhôm, loại nào hỏng thì gọt bỏ và nhập
 *      số mm qua PATCH .../:ruleId/trim (theo từng loại cây). Cây không hỏng thì bỏ qua.
 *   1b. Mỗi loại cây thợ cắt đều phải gọi PATCH .../:ruleId/trim (cây tốt nhập trimMm = 0) để được ghi là đã kiểm tra. GET .../inspection xem tình trạng.
 *   2. Chủ xưởng xem bản xem trước (đã trừ phần hỏng) rồi chốt qua POST .../confirm-production.
 *      Dự án đã giao thợ cắt mà thợ chưa kiểm tra xong thì không chốt được.
 *
 * Đường dẫn gốc: /api/v1/projects/:projectId/cut-list (prefix api/v1 đặt ở main.ts)
 *   POST  .../confirm-production Chốt sản xuất: tối ưu + QUOTED -> PRODUCTION_CONFIRMED (SHOP_OWNER)
 *   POST  .../rebuild            Tạo bù sơ đồ cho dự án đã chốt mà chưa có sơ đồ        (SHOP_OWNER)
 *   GET   .../inspection       Tình trạng kiểm tra cây nhôm    (SHOP_OWNER, WORKSHOP_FABRICATOR, QC_INSPECTOR)
 *   GET   ...                  Danh sách loại cây cần cắt      (SHOP_OWNER, WORKSHOP_FABRICATOR, QC_INSPECTOR)
 *   GET   .../:ruleId          Chi tiết sơ đồ cắt 1 loại cây   (SHOP_OWNER: từ QUOTED trở đi; WORKSHOP_FABRICATOR, QC_INSPECTOR: chỉ khi PRODUCTION_CONFIRMED)
 *   PATCH .../:ruleId/trim     Thợ cắt nhập phần hỏng của 1 loại cây (chỉ QUOTED)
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
import { MarkCutItemCompleteDto } from './dto/mark-cut-item-complete.dto'

import { CutListPlanDetailEnvelopeDto, CutListPlanListEnvelopeDto } from './dto/cut-list-response.dto'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { Roles } from '../../common/decorators/roles.decorator'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { UpdateCutSettingsDto } from './dto/update-cut-settings.dto'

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
  standardLengthMm: 5800,
  kerfMm: 3,
  trimMm: 0,
  isTrimInspected: false,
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

/** Bản xem trước (dự án QUOTED) sau khi thợ cắt nhập trim 50mm cho loại cây mẫu */
const SAMPLE_PREVIEW_TRIMMED = {
  ...SAMPLE_PLAN,
  id: null,
  isPreview: true,
  isTrimInspected: true, // sau khi gọi /trim, loại cây này luôn được server đánh dấu đã kiểm tra
  trimMm: 50,
  createdAt: null,
  updatedAt: null,
  cuttingPatterns: SAMPLE_PLAN.cuttingPatterns.map((bar) => ({ ...bar, trimMm: 50 })),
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
const NOT_ASSIGNED_MESSAGE = 'Bạn không được phân công cắt nhôm cho dự án này'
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
   Phần hỏng/méo (\`trimMm\`) mà **thợ cắt đã nhập khi dự án còn QUOTED** được trừ vào chiều dài từng loại cây tương ứng.
   Loại cây thợ cắt kiểm tra mà không hỏng có \`trimMm = 0\`. Còn loại cây chưa kiểm tra thì không chốt được.
2. Đổi trạng thái dự án \`QUOTED\` → \`PRODUCTION_CONFIRMED\`.
3. Ghi \`AuditLog\` (\`CONFIRM_PRODUCTION\`).

### Quy trình khuyến nghị (dự án đã giao thợ cắt thì thợ cắt phải kiểm tra xong, xem GET /cut-list/inspection)
1. Chủ xưởng giao thợ cắt cho dự án (\`PATCH /projects/{id}/assign-fabricator\`, cho phép khi \`QUOTED\` hoặc \`PRODUCTION_CONFIRMED\`).
2. Thợ cắt kiểm tra cây nhôm trong kho, loại nào hỏng thì gọt bỏ và nhập qua \`PATCH /cut-list/{ruleId}/trim\`.
3. Chủ xưởng xem \`GET /cut-list\` (bản xem trước đã trừ phần hỏng) rồi bấm chốt.

### Hao phí lưỡi cưa
Hao phí của 1 thanh = hao đầu trái + hao đầu phải. Đầu cắt 90° hao **3mm**, đầu cắt 45° hao **4,2mm** (3 + 1,2).
- Khung bao đứng cửa đi (1 đầu 45°, 1 đầu 90°): **7,2mm**.
- Khung bao cửa sổ, ô fix, cánh và khung bao ngang cửa đi (2 đầu 45°): **8,4mm**.

### Điều kiện
- Dự án đang ở \`QUOTED\`. Dự án ở trạng thái khác trả 400.
- Dự án **đã giao thợ cắt** mà còn loại cây chưa kiểm tra (xem GET /cut-list/inspection) trả 400. Dự án chưa giao thợ cắt cũng trả 400.
- Dự án đã có chi tiết cắt nhôm (do luồng bản vẽ 2D sinh ra). Chưa có thì trả 400.
- Có thanh dài hơn chiều dài cây khả dụng (sau khi trừ phần hỏng) thì trả 400.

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
- Sơ đồ cũ bị **ghi đè**. Phần hỏng/méo (\`trimMm\`) được giữ từ bảng kiểm tra \`ProjectProfileTrim\` đã nhập khi dự án còn QUOTED.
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
Lấy \`ruleId\` từ đây để gọi API chi tiết hoặc API nhập phần hỏng.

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
- \`standardLengthMm\`: chiều dài cây nguyên của loại cây này (mm). Thợ cắt dùng để biết cây dài bao nhiêu khi kiểm tra.
- \`doorType\`: \`CASEMENT_DOOR\` (cửa đi) | \`CASEMENT_WINDOW\` (cửa sổ) | \`FIXED_WINDOW\` (ô fix).
- \`role\`: \`FRAME\` (khung bao) | \`SASH\` (cánh).
- \`supportedSwing\`: \`IN\` (mở trong) | \`OUT\` (mở ngoài) | \`NONE\` (dùng chung).
- \`totalPieces\`: tổng số **thanh** cần cắt của loại cây này.
- \`totalStockBars\`: tổng số **cây nguyên** cần xuất kho.
- \`wastePercentage\`: % hao hụt trên tổng chiều dài cây nguyên. Với \`MIN_STOCK_BARS\`, tính mọi đoạn dư; với \`PRIORITIZE_REUSABLE_OFFCUTS\`, chỉ tính đoạn dư nhỏ hơn \`pieceAllowanceMm\` (đoạn đạt hoặc vượt ngưỡng được xem là giữ lại để tái sử dụng). Không bao gồm hao lưỡi cưa.
- \`pieceAllowanceMm\`: số dư mong muốn đã dùng khi tính (lưu lúc chốt).
- \`kerfMm\`: bề dày lưỡi cưa đã dùng (đầu 90° hao 3mm, đầu 45° hao 4,2mm).
- \`trimMm\`: phần hỏng/méo thợ cắt đã gọt bỏ của loại cây này (0 nếu chưa nhập). **Đã được trừ vào kết quả tối ưu**, kể cả bản xem trước.
- \`doorType\`, \`role\`, \`supportedSwing\`, \`standardLengthMm\` có thể là \`null\` nếu loại cây đã bị xóa khỏi danh mục (hiếm gặp), FE nên hiện "Không xác định".

### Dự án chưa chốt sản xuất (QUOTED) → BẢN XEM TRƯỚC
Dự án còn \`QUOTED\` thì API **tính tại chỗ** và trả danh sách như bình thường nhưng:
- \`isPreview = true\`, \`id = null\`, \`updatedAt = null\` (chưa lưu sơ đồ vào DB, chưa đổi trạng thái).
- Cho chủ xưởng xem trước **số cây nhôm cần lấy** và hao hụt trước khi bấm chốt. Kết quả đã tính cả phần hỏng thợ cắt nhập.
- Thợ cắt dùng danh sách này để kiểm tra kho, loại cây nào hỏng thì nhập \`trimMm\` qua \`PATCH /cut-list/{ruleId}/trim\`.
- Sau khi gọi \`POST /cut-list/confirm-production\` thì \`isPreview = false\` và sơ đồ được lưu chính thức.
- FE nên hiện nhãn "Tạm tính" khi \`isPreview = true\`.

### So sánh Option 1 / Option 2 (chỉ bản xem trước)
Với MỖI loại cây, hệ thống **luôn chạy cả 2 option** và trả trong \`options[]\` (2 phần tử: [Option 1 \`MIN_STOCK_BARS\`, Option 2 \`PRIORITIZE_REUSABLE_OFFCUTS\`]) để chủ xưởng so sánh \`totalStockBars\`, \`wastePercentage\`, \`reusableOffcutTotalMm\` rồi chọn qua \`PATCH /cut-list/{ruleId}/settings\`.
- \`options[i].isSelected\`: phương án đang được dùng làm sơ đồ.
- \`options[1].isAvailable = false\` khi Option 2 **không ra được phôi nào** (đoạn dư đều nhỏ hơn \`pieceAllowanceMm\`) hoặc **chưa nhập số dư**. \`options[1].notice\` là lý do. FE làm xám Option 2, chỉ áp dụng được Option 1.
- \`fellBackToMinBars = true\` + \`notice\`: chủ xưởng đang chọn Option 2 nhưng không khả dụng, hệ thống dùng Option 1. FE hiện banner vàng ngay tại dòng loại cây đó (thông báo theo TỪNG loại cây, không phải cả dự án).
- Danh sách không kèm \`cuttingPatterns\` trong \`options\`; xem ở API chi tiết.
- Sơ đồ đã chốt: \`options\`, \`fellBackToMinBars\`, \`notice\` đọc từ các cột đã lưu lúc chốt (CutListPlan).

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

  @Get('ready-for-assembly')
  @Roles(UserRole.ON_SITE_INSTALLER, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[THỢ LẮP / CHỦ XƯỞNG] Lấy các thanh nhôm đã cắt để ráp theo từng bộ cửa',
    description:
      'Chỉ trả các DoorCutItem có isCut=true. Mỗi item gồm mã viết trên thanh (pieceLabel), vị trí, chiều dài, góc cắt, số lượng và thông tin bộ cửa. Thợ lắp chỉ xem được project được phân công; chủ xưởng được xem mọi project.',
  })
  @ApiResponse({ status: 200, description: 'Danh sách thanh nhôm đã cắt, kèm thông tin cửa và vị trí lắp ráp' })
  async getCutItemsForAssembly(@Param('projectId', ParseUUIDPipe) projectId: string, @CurrentUser() user: User) {
    return this.cutListService.getCutItemsForAssembly(projectId, user.id, user.role)
  }

  @Patch(':itemId/cut-status')
  @Roles(UserRole.WORKSHOP_FABRICATOR)
  @ApiOperation({
    summary: '[THỢ CẮT] Đánh dấu một mã thanh đã cắt xong',
    description:
      'Chỉ thợ cắt được phân công mới cập nhật được. Một DoorCutItem có thể đại diện nhiều thanh cùng pieceLabel; isCut=true đánh dấu toàn bộ quantity của dòng đó đã cắt. Chỉ cho đánh dấu hoàn tất, không hỗ trợ bỏ trạng thái.',
  })
  @ApiBody({ type: MarkCutItemCompleteDto, examples: { completed: { value: { isCut: true } } } })
  @ApiResponse({ status: 200, description: 'Đã đánh dấu thanh/dòng thanh cắt xong' })
  @ApiResponse({ status: 400, description: 'Project chưa ở giai đoạn sản xuất hoặc isCut không phải true' })
  @ApiResponse({ status: 403, description: 'Thợ cắt không được phân công project' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy project hoặc item' })
  async markCutItemComplete(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() _dto: MarkCutItemCompleteDto,
    @CurrentUser() user: User,
  ) {
    return this.cutListService.markCutItemComplete(projectId, itemId, user.id)
  }

  // -------------------------------------------------------------------------
  // GET /projects/:projectId/cut-list/inspection  -  Tình trạng kiểm tra cây nhôm của thợ cắt
  // -------------------------------------------------------------------------
  @Get('inspection')
  @Roles(UserRole.SHOP_OWNER, UserRole.WORKSHOP_FABRICATOR, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / THỢ CẮT / QC] Xem thợ cắt đã kiểm tra cây nhôm chưa',
    description: `
Trả tình trạng kiểm tra theo **từng loại cây**. Một loại cây được xem là **đã kiểm tra** khi thợ cắt đã nhập
phần hỏng (\`trimMm\`) qua \`PATCH /cut-list/{ruleId}/trim\`, kể cả cây tốt (nhập \`trimMm = 0\`).

- \`completed\`: \`true\` khi mọi loại cây đều đã kiểm tra. Chủ xưởng nhìn cờ này trước khi bấm chốt sản xuất.
- \`pendingProfiles\`: các loại cây còn chưa kiểm tra.
- \`applicable\`: \`true\` khi dự án còn \`QUOTED\` (thợ cắt còn kiểm tra / nhập được).
- \`assignedFabricator\`: thợ cắt được giao (\`null\` nếu chưa giao).

> Dự án **đã giao thợ cắt** mà \`completed = false\` thì \`POST /cut-list/confirm-production\` trả 400. Dự án chưa giao thợ cắt cũng trả 400.
    `,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiResponse({
    status: 200,
    description: 'Tình trạng kiểm tra cây nhôm',
    schema: {
      example: {
        success: true,
        data: {
          projectId: SAMPLE_PROJECT_ID,
          projectStatus: 'QUOTED',
          applicable: true,
          assignedFabricator: {
            id: 'e5db1081-c751-4d53-9aeb-fc4709f06f32',
            fullName: 'Nguyễn Văn A',
            phone: '0900000000',
          },
          totalProfileTypes: 5,
          inspectedProfileTypes: 3,
          completed: false,
          lastInspectedAt: SAMPLE_TIME,
          pendingProfiles: [
            {
              ruleId: SAMPLE_RULE_ID,
              profileCode: 'C3318',
              profileName: 'Khung bao cửa sổ mở quay/hất',
              isInspected: false,
              trimMm: 0,
              note: null,
              inspectedAt: null,
            },
          ],
          profiles: [
            {
              ruleId: SAMPLE_RULE_ID,
              profileCode: 'C3303',
              profileName: 'Cánh cửa đi mở trong',
              isInspected: true,
              trimMm: 50,
              note: 'Đầu cây bị móp',
              inspectedAt: SAMPLE_TIME,
            },
          ],
        },
      },
    },
  })
  @ApiForbiddenResponse({
    description: 'Tài khoản không phải SHOP_OWNER, WORKSHOP_FABRICATOR hoặc QC_INSPECTOR',
    schema: errorSchema(403, FORBIDDEN_MESSAGE, `${BASE_PATH}/inspection`),
  })
  @ApiResponse({
    status: 404,
    description: PROJECT_NOT_FOUND,
    schema: errorSchema(404, PROJECT_NOT_FOUND, `${BASE_PATH}/inspection`),
  })
  getInspection(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.cutListService.getInspection(projectId)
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

### Quyền xem theo trạng thái dự án
| Trạng thái | SHOP_OWNER | WORKSHOP_FABRICATOR / QC_INSPECTOR |
|---|---|---|
| \`SURVEYING\` | 400 | 400 |
| \`QUOTED\` | Xem được, trả **bản xem trước** (\`isPreview = true\`, \`id = null\`) | 400 |
| \`PRODUCTION_CONFIRMED\` | Xem được (sơ đồ đã lưu) | Xem được |
| \`MANUFACTURING\` trở đi | Xem được (sơ đồ đã lưu) | 400 |

> Thợ cắt và QC **chỉ** xem được chi tiết khi dự án đang \`PRODUCTION_CONFIRMED\`. Ở các trạng thái khác chỉ dùng được \`GET /cut-list\` (danh sách).

### Response 200
\`{ success: true, data: {...} }\`. Gồm các field như API danh sách (\`profileCode\`, \`doorType\`, \`role\`,
\`supportedSwing\`, \`standardLengthMm\`, \`totalPieces\`, \`cutSequence\`, \`totalStockBars\`, \`trimMm\`...) và thêm \`cuttingPatterns[]\`.

### Cách hiển thị \`cuttingPatterns[]\`
Mỗi phần tử là **1 cây nhôm nguyên**, thợ lấy lần lượt từ \`barIndex\` = 1 trở đi:
- \`barIndex\`: thứ tự cây. Cây 1 được lấp đầy nhất nên cắt trước.
- \`stockLength\`: chiều dài cây nguyên (mm). \`trimMm\`: đầu cây bỏ đi vì hỏng/méo.
- \`kerfLossMm\`: hao lưỡi cưa của cả cây (cộng hao 2 đầu của mọi thanh). \`offcutMm\`: đoạn dư cuối cây (có thể tận dụng).
- \`waste\` = \`trimMm\` + \`kerfLossMm\` + \`offcutMm\`.
- \`cuts[]\`: các thanh cắt từ cây này, gồm \`length\`, \`pieceLabel\` (mã viết bút lông),
  \`cutAngleLeft\`, \`cutAngleRight\` (45 = cắt vát, 90 = cắt vuông), \`lossMm\`.

### Cách tính \`lossMm\` (hao lưỡi cưa của 1 thanh = hao đầu trái + hao đầu phải)
- Đầu cắt 90°: **3mm**. Đầu cắt 45°: **4,2mm** (3 + 1,2).
- Khung bao đứng cửa đi (45° + 90°): **7,2mm**.
- Khung bao cửa sổ, ô fix, cánh, khung bao ngang cửa đi (45° + 45°): **8,4mm**.

> Thứ tự trong \`cuts[]\` là thứ tự thanh xuất hiện trong dữ liệu, không sắp theo độ dài.

### So sánh 2 option (dự án QUOTED)
\`options[]\` có 2 phần tử, mỗi phần tử kèm \`cuttingPatterns\` riêng của phương án đó để FE vẽ so sánh. Option 2 không ra phôi thì \`options[1].isAvailable = false\` kèm \`notice\`. \`fellBackToMinBars\` / \`notice\` ở cấp ngoài cho biết chủ xưởng đang chọn Option 2 mà phải dùng Option 1. Sơ đồ đã chốt: \`options\` đọc từ DB, chỉ phương án \`isSelected\` có \`cuttingPatterns\`.
    `,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiParam({ name: 'ruleId', description: 'ID loại cây (UUID), lấy từ API danh sách' })
  @ApiResponse({
    status: 200,
    description:
      'Sơ đồ cắt của loại cây. Chủ xưởng xem khi QUOTED thì là bản xem trước (isPreview = true), còn lại là sơ đồ đã lưu',
    schema: successSchema(CutListPlanDetailEnvelopeDto, { success: true, data: SAMPLE_PLAN }),
  })
  @ApiResponse({
    status: 400,
    description:
      'projectId hoặc ruleId không phải UUID hợp lệ; dự án còn SURVEYING; hoặc thợ cắt / QC xem khi dự án không ở PRODUCTION_CONFIRMED',
    schema: errorSchema(
      400,
      'Thợ cắt / QC chỉ xem được sơ đồ cắt chi tiết khi dự án ở PRODUCTION_CONFIRMED',
      `${BASE_PATH}/${SAMPLE_RULE_ID}`,
    ),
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
  findOne(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('ruleId', ParseUUIDPipe) ruleId: string,
    @CurrentUser() user: User,
  ) {
    return this.cutListService.findOne(projectId, ruleId, user.role)
  }

  // -------------------------------------------------------------------------
  // PATCH /projects/:projectId/cut-list/:ruleId/trim  -  Thợ cắt nhập phần hỏng
  // -------------------------------------------------------------------------
  @Patch(':ruleId/trim')
  @Roles(UserRole.WORKSHOP_FABRICATOR) // chỉ thợ cắt nhập số hỏng/méo
  @ApiOperation({
    summary: '[THỢ CẮT] Kiểm tra cây nhôm, nhập phần hỏng đã gọt bỏ của 1 loại cây (theo ruleId)',
    description: `
### Khi nào dùng
Chỉ khi dự án còn **\`QUOTED\`** (trước khi chủ xưởng chốt), thợ cắt được giao dự án kiểm tra cây nhôm trong kho:
- Loại cây nào **hỏng/méo đầu** thì gọt bỏ phần đó, rồi gọi API này với \`ruleId\` của loại cây và số mm đã gọt (\`trimMm\`).
- Loại cây nào **không hỏng** thì vẫn gọi API này với \`trimMm = 0\` để được ghi là **đã kiểm tra** (\`isInspected = true\`).
- Số \`trimMm\` **theo từng loại cây**: mỗi lần gọi chỉ ảnh hưởng đúng loại cây ở \`ruleId\` (VD cây C3303 gọt 50mm, cây C3328 gọt 30mm thì gọi 2 lần).
- Gọi lại để sửa số đã nhập. Nhập \`0\` để hủy.

Quy trình: thợ cắt xem danh sách dự án được giao (\`GET /projects/my-assigned\`) → \`GET /projects/{projectId}/cut-list\` (lấy \`ruleId\`, \`standardLengthMm\`)
→ kiểm tra kho → gọi API này cho TỪNG loại cây (hỏng thì nhập số mm đã gọt, tốt thì nhập 0) → khi mọi loại cây đã kiểm tra (\`GET /cut-list/inspection\` trả \`completed = true\`) → chủ xưởng xem bản xem trước rồi chốt sản xuất.

### Cách tính
Hệ thống lấy **chiều dài chuẩn** (\`standardLengthMm\`, VD 5800) **trừ \`trimMm\`**, rồi chạy lại thuật toán
**chỉ cho loại cây này** (các loại cây khác giữ nguyên). \`trimMm\` áp dụng cho **mọi cây** của loại này trong dự án (xem như cả lô cùng hỏng).
> Chạy lại có thể làm \`totalStockBars\` tăng (VD 2 → 3 cây), FE nên cập nhật lại số cây cần lấy sau khi gọi.

### Hành vi theo trạng thái dự án
| Trạng thái | Hành vi |
|---|---|
| \`QUOTED\` | Lưu số \`trimMm\` của loại cây (chưa có sơ đồ chính thức). Trả **bản xem trước** mới (\`isPreview = true\`). Khi chủ xưởng chốt, hệ thống dùng số này để tối ưu. |
| \`PRODUCTION_CONFIRMED\` / \`MANUFACTURING\` | Không cho cập nhật trim; trả 400. Giá trị đã nhập khi QUOTED tiếp tục được dùng cho sơ đồ. |
| Trạng thái khác | Trả 400. |

### Điều kiện
- Tài khoản role \`WORKSHOP_FABRICATOR\` và **được chủ xưởng giao dự án này** (\`assign-fabricator\`). Không được giao trả 403.
- Nếu sau khi trừ phần hỏng mà có thanh dài hơn cây khả dụng thì trả 400 và **không lưu**.

### Đánh dấu đã kiểm tra (server tự làm)
Mỗi lần gọi thành công, hệ thống **tự động** ghi vào \`ProjectProfileTrim\`: \`isInspected = true\`, \`inspectedAt\` (thời điểm gọi) và \`inspectorId\` (lấy từ JWT) cho loại cây này,
**kể cả khi \`trimMm = 0\`** (cây tốt). Áp dụng cho cả dự án \`QUOTED\` lẫn \`PRODUCTION_CONFIRMED\` / \`MANUFACTURING\`.
- **FE KHÔNG gửi \`isInspected\`**: body chỉ nhận \`trimMm\` và \`note\`, gửi field lạ trả 400.
- Kết quả hiện ở response với tên **\`isTrimInspected = true\`** (cột DB tên \`isInspected\`; \`GET /cut-list/inspection\` trả \`isInspected\` cho từng loại cây).
- Chủ xưởng chỉ chốt sản xuất được khi mọi loại cây đều đã được đánh dấu như vậy (\`GET /cut-list/inspection\` trả \`completed = true\`).

### Response 200
\`{ success: true, data: {...} }\`: sơ đồ cắt mới của loại cây (cùng cấu trúc API chi tiết), \`trimMm\` đã cập nhật và \`isTrimInspected = true\`.
    `,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiParam({ name: 'ruleId', description: 'ID loại cây (UUID), lấy từ API danh sách' })
  @ApiBody({
    type: AdjustTrimDto,
    examples: {
      'Cây hỏng đầu, gọt bỏ 50mm': { value: { trimMm: 50, note: 'Đầu cây bị móp khi vận chuyển' } },
      'Cây tốt (hủy phần hỏng đã nhập)': { value: { trimMm: 0 } },
    },
  })
  @ApiResponse({
    status: 200,
    description:
      'Đã chạy lại. Dự án QUOTED trả bản xem trước mới của loại cây (isPreview = true); dự án đã chốt trả sơ đồ đã lưu.',
    schema: successSchema(CutListPlanDetailEnvelopeDto, { success: true, data: SAMPLE_PREVIEW_TRIMMED }),
  })
  @ApiResponse({
    status: 400,
    description:
      'Dữ liệu không hợp lệ: UUID sai, trimMm ngoài 0-500, dự án không ở QUOTED, hoặc có thanh dài hơn cây khả dụng.',
    schema: errorSchema(
      400,
      'Chỉ nhập phần hỏng/méo của cây nhôm khi dự án đang ở QUOTED',
      `${BASE_PATH}/${SAMPLE_RULE_ID}/trim`,
    ),
  })
  @ApiForbiddenResponse({
    description: 'Tài khoản không phải WORKSHOP_FABRICATOR, hoặc không được giao dự án này',
    schema: errorSchema(403, NOT_ASSIGNED_MESSAGE, `${BASE_PATH}/${SAMPLE_RULE_ID}/trim`),
  })
  @ApiResponse({
    status: 404,
    description: 'Không tìm thấy dự án, hoặc loại cây này không nằm trong danh sách cây cần cắt / chưa có sơ đồ cắt',
    schema: errorSchema(404, PLAN_NOT_FOUND, `${BASE_PATH}/${SAMPLE_RULE_ID}/trim`),
  })
  @ApiResponse({
    status: 409,
    description:
      'Loại cây này đã có thanh được cắt nên không thể chạy lại sơ đồ, hoặc dự án vừa được chủ xưởng chốt sản xuất',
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
    @CurrentUser() user: User, // lấy user từ JWT để ghi AuditLog và kiểm tra thợ cắt được giao dự án
  ) {
    return this.cutListService.adjustTrim(projectId, ruleId, dto, user.id)
  }

  // -------------------------------------------------------------------------
  // POST /projects/:projectId/cut-list/reset-settings  -  Reset về mặc định
  // -------------------------------------------------------------------------
  @Post('reset-settings')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Reset sơ đồ cắt về mặc định (lưỡi cưa 3mm, số dư theo danh mục, phần hỏng 0mm)',
    description: `
Dùng khi dự án còn **\`QUOTED\`** mà chỉnh thử không ưng:
- Xóa mọi \`kerfMm\` / \`pieceAllowanceMm\` chủ xưởng đã chỉnh: lưỡi cưa về **3mm**, số dư về giá trị trong danh mục cây nhôm.
- Đưa phần hỏng (\`trimMm\`) thợ cắt đã nhập của mọi loại cây về **0mm**. Trạng thái "đã kiểm tra" của thợ cắt được giữ nguyên.
- Chạy lại thuật toán cho toàn bộ loại cây.

FE nên hỏi xác nhận trước khi gọi.

### Response 201
\`{ success: true, data: [...] }\`: danh sách loại cây (bản xem trước), cùng cấu trúc và thứ tự với \`GET /cut-list\`.
    `,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiResponse({
    status: 201,
    description: 'Đã reset và tính lại. Trả danh sách loại cây (isPreview = true)',
    schema: successSchema(CutListPlanListEnvelopeDto, { success: true, data: SAMPLE_LIST }),
  })
  @ApiResponse({
    status: 400,
    description: 'Dự án không ở QUOTED',
    schema: errorSchema(400, 'Chỉ reset sơ đồ khi dự án đang ở trạng thái QUOTED', `${BASE_PATH}/reset-settings`),
  })
  @ApiForbiddenResponse({
    description: 'Tài khoản không phải SHOP_OWNER',
    schema: errorSchema(403, FORBIDDEN_MESSAGE, `${BASE_PATH}/reset-settings`),
  })
  @ApiResponse({
    status: 404,
    description: PROJECT_NOT_FOUND,
    schema: errorSchema(404, PROJECT_NOT_FOUND, `${BASE_PATH}/reset-settings`),
  })
  resetSettings(@Param('projectId', ParseUUIDPipe) projectId: string, @CurrentUser() user: User) {
    return this.cutListService.resetCutSettings(projectId, user.id)
  }

  // -------------------------------------------------------------------------
  // PATCH /projects/:projectId/cut-list/:ruleId/settings  -  Chủ xưởng chỉnh thông số / chiến lược tối ưu
  // -------------------------------------------------------------------------
  @Patch(':ruleId/settings')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Chọn option tối ưu (Option 1 / Option 2) và chỉnh lưỡi cưa / số dư cho 1 loại cây',
    description: `
Dùng khi dự án còn **\`QUOTED\`**. Đây là API để chủ xưởng **chọn option** mình muốn cho từng loại cây.

### Luồng chọn option
1. Gọi \`GET /cut-list\`: **hệ thống tự chạy cả 2 option** cho từng loại cây và trả về trong \`options[]\` (Option 1 \`MIN_STOCK_BARS\` và Option 2 \`PRIORITIZE_REUSABLE_OFFCUTS\`), kèm số cây, % hao hụt, tổng phôi. Chủ xưởng **không nhập số liệu của option**, chỉ xem và so sánh.
2. Option nào có \`isAvailable = false\` thì không áp dụng được (Option 2 không ra phôi, hoặc chưa có số dư), lý do nằm ở \`notice\`.
3. Chủ xưởng chọn option bằng API này: gửi \`optimizationStrategy\` = giá trị \`strategy\` của option muốn dùng. Loại cây chưa chọn thì mặc định dùng Option 1.

### Body (chỉ gửi field cần đổi, ít nhất một field)
- \`optimizationStrategy\`: \`MIN_STOCK_BARS\` (Option 1, ưu tiên ít cây, rồi giảm đoạn dư lớn nhất) hoặc \`PRIORITIZE_REUSABLE_OFFCUTS\` (Option 2, ưu tiên gom phôi đạt mức dư mong muốn, không tốn thêm cây so với Option 1).
- \`pieceAllowanceMm\`: số dư mong muốn cuối mỗi cây (0 đến 1000). Option 2 chỉ chạy khi số này lớn hơn 0.
- \`kerfMm\`: bề dày lưỡi cưa (0 đến 10, tối đa 1 chữ số thập phân). Mặc định 3. Đầu cắt 45° hao thêm 1,2mm.

### Lưu ý
- Số này áp dụng **riêng cho loại cây trên URL trong dự án này**, không đổi danh mục cây nhôm và không ảnh hưởng dự án khác.
- Hệ thống chạy thử thuật toán với số mới, hợp lệ mới lưu. Phần hỏng thợ cắt đã nhập (\`trimMm\`) được giữ nguyên.
- Chỉnh được nhiều lần, nhiều loại cây. Khi chủ xưởng chốt sản xuất (\`POST /cut-list/confirm-production\`), hệ thống dùng đúng option đã chọn cho từng loại cây.
- Chọn Option 2 mà không khả dụng thì vẫn lưu được, nhưng \`fellBackToMinBars = true\` kèm \`notice\`, sơ đồ dùng Option 1.
- Muốn bỏ hết số đã chỉnh và option đã chọn thì gọi \`POST /cut-list/reset-settings\`.

### Response 200
Bản xem trước mới của loại cây (\`isPreview = true\`), cùng cấu trúc API chi tiết. \`options[]\` có cả 2 phương án kèm \`cuttingPatterns\`, phương án đang áp dụng có \`isSelected = true\`. \`kerfMm\`, \`pieceAllowanceMm\`, \`totalStockBars\`, \`wastePercentage\` là số sau khi tính lại.
FE nên gọi lại \`GET /cut-list\` để cập nhật tổng số cây của cả dự án.
    `,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiParam({ name: 'ruleId', description: 'ID loại cây (UUID), lấy từ API danh sách' })
  @ApiBody({
    type: UpdateCutSettingsDto,
    examples: {
      'Đổi lưỡi cưa': { value: { kerfMm: 4 } },
      'Đổi số dư': { value: { pieceAllowanceMm: 500 } },
      'Chọn Option 1 (vắt kiệt)': { value: { optimizationStrategy: 'MIN_STOCK_BARS' } },
      'Chọn Option 2 (gom phôi, kèm số dư mong muốn)': {
        value: { optimizationStrategy: 'PRIORITIZE_REUSABLE_OFFCUTS', pieceAllowanceMm: 500 },
      },
      'Đổi cả hai': { value: { kerfMm: 3.5, pieceAllowanceMm: 700 } },
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Đã chạy lại thuật toán, trả bản xem trước mới của loại cây',
    schema: successSchema(CutListPlanDetailEnvelopeDto, { success: true, data: SAMPLE_PREVIEW_TRIMMED }),
  })
  @ApiResponse({
    status: 400,
    description:
      'Không gửi field nào, giá trị ngoài khoảng cho phép, dự án không ở QUOTED, hoặc có thanh dài hơn cây khả dụng',
    schema: errorSchema(
      400,
      'Chỉ chỉnh lưỡi cưa / số dư khi dự án đang ở trạng thái QUOTED',
      `${BASE_PATH}/${SAMPLE_RULE_ID}/settings`,
    ),
  })
  @ApiForbiddenResponse({
    description: 'Tài khoản không phải SHOP_OWNER',
    schema: errorSchema(403, FORBIDDEN_MESSAGE, `${BASE_PATH}/${SAMPLE_RULE_ID}/settings`),
  })
  @ApiResponse({
    status: 404,
    description: 'Không tìm thấy dự án, hoặc loại cây không nằm trong danh sách cây cần cắt',
    schema: errorSchema(404, PROJECT_NOT_FOUND, `${BASE_PATH}/${SAMPLE_RULE_ID}/settings`),
  })
  updateCutSettings(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('ruleId', ParseUUIDPipe) ruleId: string,
    @Body() dto: UpdateCutSettingsDto,
    @CurrentUser() user: User,
  ) {
    return this.cutListService.updateCutSettings(projectId, ruleId, dto, user.id)
  }
}
