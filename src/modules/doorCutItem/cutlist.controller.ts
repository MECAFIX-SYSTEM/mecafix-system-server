/**
 * cutlist.controller.ts - API CẮT NHÔM + CẮT / QC / RÁP TỪNG THANH
 *
 * Đường dẫn gốc: /api/v1/projects/:projectId/cut-list
 *
 * QUOTED:
 *   PATCH :ruleId/trim            Thợ cắt kiểm cây, nhập phần hỏng       (WORKSHOP_FABRICATOR)
 *   POST  inspection/bulk-trim    Thợ cắt kiểm tra NHIỀU loại cây         (WORKSHOP_FABRICATOR)
 *   PATCH :ruleId/settings        Chủ xưởng chỉnh lưỡi cưa / số dư        (SHOP_OWNER)
 *   POST  reset-settings          Reset về mặc định                       (SHOP_OWNER)
 *   GET   inspection              Tình trạng kiểm tra cây nhôm            (SHOP_OWNER, WORKSHOP_FABRICATOR, QC_INSPECTOR)
 *   GET   qc-inspection           Tình trạng QC duyệt kiểm cây nhôm       (SHOP_OWNER, WORKSHOP_FABRICATOR, QC_INSPECTOR)
 *   PATCH :ruleId/qc-inspection   QC duyệt (đạt / lỗi) 1 loại cây         (QC_INSPECTOR)
 *   POST  qc-inspection/bulk-pass QC duyệt ĐẠT nhiều loại cây             (QC_INSPECTOR)
 *   POST  confirm-production      Chốt sản xuất                           (SHOP_OWNER)
 * PRODUCTION_CONFIRMED:
 *   GET   items                   Danh sách từng thanh (itemId)           (WORKSHOP_FABRICATOR, QC_INSPECTOR, SHOP_OWNER)
 *   PATCH :itemId/cut-status      Thợ cắt đánh dấu 1 thanh đã cắt         (WORKSHOP_FABRICATOR)
 *   POST  items/bulk-cut-status   Thợ cắt đánh dấu nhiều thanh            (WORKSHOP_FABRICATOR)
 *   PATCH items/:itemId/qc        QC 1 thanh                              (QC_INSPECTOR)
 *   POST  items/bulk-qc-pass      QC đạt nhiều thanh                      (QC_INSPECTOR)
 * MANUFACTURING:
 *   GET   ready-for-assembly      Thanh theo từng bộ cửa để ráp           (ON_SITE_INSTALLER, SHOP_OWNER, QC_INSPECTOR)
 *   PATCH doors/:doorId/assembled Thợ lắp báo ráp xong 1 bộ cửa           (ON_SITE_INSTALLER)
 *
 * LƯU Ý THỨ TỰ KHAI BÁO: các route tĩnh (items, inspection, qc-inspection, ready-for-assembly) phải đứng TRƯỚC `@Get(':ruleId')`.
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
import { BulkAdjustTrimDto } from './dto/bulk-adjust-trim.dto'
import { MarkCutItemCompleteDto } from './dto/mark-cut-item-complete.dto'
import { BulkItemIdsDto } from './dto/bulk-item-ids.dto'
import { QcCutItemDto } from './dto/qc-cut-item.dto'
import { BulkQcInspectTrimDto, QcInspectTrimDto } from './dto/qc-inspect-trim.dto'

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
const SAMPLE_ITEM_ID = 'aa10c5fd-42db-4a12-b110-a9af887c1006'
const SAMPLE_DOOR_ID = 'd6ff18a2-50d5-4176-82d2-64122744ca6f'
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
  isTrimInspected: true,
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
   Loại cây thợ cắt kiểm tra mà không hỏng có \`trimMm = 0\`. Còn loại cây chưa kiểm tra, hoặc chưa được QC duyệt đạt, thì không chốt được (kiểm tra trước khi chạy tối ưu).
2. Đổi trạng thái dự án \`QUOTED\` → \`PRODUCTION_CONFIRMED\`.
3. Ghi \`AuditLog\` (\`CONFIRM_PRODUCTION\`).

### Quy trình khuyến nghị (dự án đã giao thợ cắt thì thợ cắt phải kiểm tra xong, xem GET /cut-list/inspection)
1. Chủ xưởng giao thợ cắt cho dự án (\`PATCH /projects/{id}/assign-fabricator\`, cho phép khi \`QUOTED\` hoặc \`PRODUCTION_CONFIRMED\`).
2. Thợ cắt kiểm tra cây nhôm trong kho, loại nào hỏng thì gọt bỏ và nhập qua \`PATCH /cut-list/{ruleId}/trim\`.
3. QC đối chiếu cây thực tế trong kho và duyệt từng loại cây (\`PATCH /cut-list/{ruleId}/qc-inspection\`) hoặc duyệt nhiều loại (\`POST /cut-list/qc-inspection/bulk-pass\`). Loại cây QC trả về (\`REJECTED\`) thì thợ cắt kiểm lại rồi QC duyệt lại.
4. Khi \`GET /cut-list/qc-inspection\` trả \`summary.allQcPassed = true\`, chủ xưởng xem \`GET /cut-list\` (bản xem trước đã trừ phần hỏng) rồi bấm chốt.

### Hao phí lưỡi cưa
Hao phí của 1 thanh = hao đầu trái + hao đầu phải. Đầu cắt 90° hao **3mm**, đầu cắt 45° hao **4,2mm** (3 + 1,2).
- Khung bao đứng cửa đi (1 đầu 45°, 1 đầu 90°): **7,2mm**.
- Khung bao cửa sổ, ô fix, cánh và khung bao ngang cửa đi (2 đầu 45°): **8,4mm**.

### Điều kiện
- Dự án đang ở \`QUOTED\`. Dự án ở trạng thái khác trả 400.
- Dự án **đã giao thợ cắt** mà còn loại cây chưa kiểm tra (xem GET /cut-list/inspection) trả 400. Dự án chưa giao thợ cắt cũng trả 400.
- Còn loại cây **chưa được QC duyệt đạt** (\`qcStatus\` là \`PENDING\` hoặc \`REJECTED\`, kể cả khi thợ cắt kiểm lại sau lần QC gần nhất nên kết quả QC cũ mất hiệu lực, xem GET /cut-list/qc-inspection) trả 400.
- Dự án đã có chi tiết cắt nhôm (do luồng bản vẽ 2D sinh ra). Chưa có thì trả 400.
- Có thanh dài hơn chiều dài cây khả dụng (sau khi trừ phần hỏng) thì trả 400.

### Response 201
\`{ success: true, data: [...] }\`: danh sách loại cây cần cắt, **cùng cấu trúc và thứ tự** với \`GET /projects/{projectId}/cut-list\`
(cửa đi → cửa sổ → ô fix, khung bao trước cánh sau). FE có thể dùng luôn, không cần gọi lại GET.

> Sau khi chốt, thợ cắt lấy từng thanh qua \`GET /cut-list/items\`.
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
      'UUID sai, dự án không ở trạng thái QUOTED, chưa giao thợ cắt / thợ cắt chưa kiểm xong cây, QC chưa duyệt đạt đủ mọi loại cây, dự án chưa có chi tiết cắt nhôm, hoặc có thanh dài hơn cây nhôm.',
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
  // GET /projects/:projectId/cut-list  -  Danh sách loại cây cần cắt
  // -------------------------------------------------------------------------
  @Get()
  @Roles(UserRole.SHOP_OWNER, UserRole.WORKSHOP_FABRICATOR, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / THỢ CẮT / QC] Danh sách các loại cây nhôm cần cắt của dự án',
    description: `
Sơ đồ cắt được hệ thống **tự tạo khi chốt đơn** (QUOTED → PRODUCTION_CONFIRMED).
API này trả danh sách loại cây (khung bao, cánh...) cần cắt, **không kèm** \`cuttingPatterns\` cho nhẹ.
Lấy \`ruleId\` từ đây để gọi API chi tiết hoặc API nhập phần hỏng. **Thợ cắt chỉ xem được dự án được giao** (không thì 403).

> Muốn lấy **từng thanh** (itemId) để đánh dấu đã cắt thì dùng \`GET /cut-list/items\`.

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
    description:
      'Tài khoản không phải SHOP_OWNER, WORKSHOP_FABRICATOR hoặc QC_INSPECTOR; hoặc thợ cắt không được giao dự án này',
    schema: errorSchema(403, FORBIDDEN_MESSAGE, BASE_PATH),
  })
  @ApiResponse({
    status: 404,
    description: PROJECT_NOT_FOUND,
    schema: errorSchema(404, PROJECT_NOT_FOUND, BASE_PATH),
  })
  findByProject(@Param('projectId', ParseUUIDPipe) projectId: string, @CurrentUser() user: User) {
    return this.cutListService.findByProject(projectId, user.id, user.role)
  }

  // -------------------------------------------------------------------------
  // GET /projects/:projectId/cut-list/items  -  Danh sách từng thanh (itemId)  [MỚI]
  // -------------------------------------------------------------------------
  @ApiTags('Luồng 3: Sản xuất & QC')
  @Get('items')
  @Roles(UserRole.WORKSHOP_FABRICATOR, UserRole.QC_INSPECTOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[THỢ CẮT / QC / CHỦ XƯỞNG] Danh sách từng thanh cần cắt kèm itemId, trạng thái cắt và QC',
    description: `
Trả các dòng \`DoorCutItem\` của dự án đã chốt sản xuất (từ \`PRODUCTION_CONFIRMED\` trở đi). Thợ cắt chỉ xem được dự án được giao.

- **Thợ cắt**: lấy \`itemId\` ở đây để gọi \`PATCH /cut-list/{itemId}/cut-status\` hoặc \`POST /cut-list/items/bulk-cut-status\`.
  Dòng có \`qcStatus = REJECTED\` là thanh QC trả về (xem \`qcFailReason\`, \`reworkCount\`), cần cắt lại.
- Mỗi dòng có \`qcTickets[]\`: lịch sử biên bản QC gắn với thanh, gồm người kiểm, kết quả, checklist, lý do và ảnh minh chứng (nếu có).
- **QC**: dòng \`isCut = true\` và \`qcStatus = PENDING\` là thanh chờ kiểm. Duyệt qua \`PATCH /cut-list/items/{itemId}/qc\` hoặc \`POST /cut-list/items/bulk-qc-pass\`.
- \`pieceLabel\` là mã viết bút lông lên thanh; một dòng có thể đại diện nhiều thanh cùng mã (\`quantity\`).
- \`summary.allCutQcPassed = true\` khi mọi dòng đã cắt và QC đạt: lúc đó QC gọi \`POST /projects/{id}/qc/cutting\` để chuyển \`MANUFACTURING\`.
    `,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiResponse({
    status: 200,
    description: 'Danh sách dòng thanh kèm tổng hợp tiến độ cắt / QC',
    schema: {
      example: {
        success: true,
        data: {
          project: { id: SAMPLE_PROJECT_ID, code: 'PRJ-2026-001', status: 'PRODUCTION_CONFIRMED' },
          summary: {
            totalLines: 24,
            cutLines: 10,
            readyForQcLines: 8,
            qcPassedLines: 2,
            qcRejectedLines: 1,
            allCutQcPassed: false,
          },
          items: [
            {
              id: SAMPLE_ITEM_ID,
              doorId: SAMPLE_DOOR_ID,
              autoDoorLabel: 'D01',
              pieceLabel: 'D01-KBĐ',
              componentPosition: null,
              partName: 'Khung bao đứng',
              profileCode: 'C3328',
              profileName: 'Khung bao cửa đi',
              cutLengthMm: 2155,
              cutAngleLeft: 45,
              cutAngleRight: 90,
              quantity: 2,
              isCut: true,
              cutAt: SAMPLE_TIME,
              reworkCount: 0,
              qcStatus: 'PENDING',
              qcFailReason: null,
              isAssembled: false,
            },
          ],
        },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'Dự án chưa chốt sản xuất (chưa có danh sách thanh)',
    schema: errorSchema(400, 'Dự án chưa chốt sản xuất, chưa có danh sách thanh cắt', `${BASE_PATH}/items`),
  })
  @ApiForbiddenResponse({
    description: 'Thợ cắt không được giao dự án này, hoặc sai role',
    schema: errorSchema(403, NOT_ASSIGNED_MESSAGE, `${BASE_PATH}/items`),
  })
  @ApiResponse({
    status: 404,
    description: PROJECT_NOT_FOUND,
    schema: errorSchema(404, PROJECT_NOT_FOUND, `${BASE_PATH}/items`),
  })
  listCutItems(@Param('projectId', ParseUUIDPipe) projectId: string, @CurrentUser() user: User) {
    return this.cutListService.listCutItems(projectId, user.id, user.role)
  }

  // -------------------------------------------------------------------------
  // GET /projects/:projectId/cut-list/ready-for-assembly  -  Thợ lắp lấy thanh theo bộ cửa
  // -------------------------------------------------------------------------
  @ApiTags('Luồng 3: Sản xuất & QC')
  @Get('ready-for-assembly')
  @Roles(UserRole.ON_SITE_INSTALLER, UserRole.SHOP_OWNER, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[THỢ LẮP / CHỦ XƯỞNG / QC] Lấy các thanh nhôm đã cắt để ráp, gom theo từng bộ cửa',
    description: `
Chỉ dùng khi dự án ở \`MANUFACTURING\`, \`READY_TO_SHIP\` hoặc \`INSTALLING\`. Thợ lắp chỉ thấy các bộ cửa được giao cho mình (kèm \`assignment\`: hạn, trạng thái, quá hạn).

Response gom theo **bộ cửa** (\`doors[]\`), mỗi bộ có:
- Thông tin bộ cửa: \`doorCode\`, \`doorType\`, \`openingDirection\`, phủ bì, \`frameQcStatus\` (\`PENDING\` | \`PASSED\` | \`REJECTED\`), \`frameQcFailReason\` (lý do QC trả về, nếu có).
- \`items[]\`: các thanh của bộ đó với \`pieceLabel\` (mã viết trên thanh), \`partName\`, \`profileCode\`, \`cutLengthMm\`, góc cắt, \`quantity\`, \`isAssembled\`.
- \`isAssembled = true\` khi mọi dòng thanh của bộ đã được báo ráp xong.

Ráp xong một bộ thì gọi \`PATCH /cut-list/doors/{doorId}/assembled\`. Bộ \`frameQcStatus = REJECTED\` là bộ QC trả về, sửa rồi báo ráp lại.
    `,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiResponse({ status: 200, description: 'Danh sách bộ cửa kèm các thanh đã cắt để ráp' })
  @ApiResponse({ status: 400, description: 'Dự án chưa ở giai đoạn lắp ráp' })
  @ApiForbiddenResponse({ description: 'Thợ lắp chưa được giao bộ cửa nào ở dự án này' })
  @ApiResponse({ status: 404, description: PROJECT_NOT_FOUND })
  async getCutItemsForAssembly(@Param('projectId', ParseUUIDPipe) projectId: string, @CurrentUser() user: User) {
    return this.cutListService.getCutItemsForAssembly(projectId, user.id, user.role)
  }

  // -------------------------------------------------------------------------
  // POST /projects/:projectId/cut-list/items/bulk-cut-status  -  Thợ cắt đánh dấu nhiều thanh  [MỚI]
  // -------------------------------------------------------------------------
  @ApiTags('Luồng 3: Sản xuất & QC')
  @Post('items/bulk-cut-status')
  @Roles(UserRole.WORKSHOP_FABRICATOR)
  @ApiOperation({
    summary: '[THỢ CẮT] Đánh dấu NHIỀU dòng thanh đã cắt xong trong 1 lần gọi',
    description:
      'Giống PATCH /cut-list/{itemId}/cut-status nhưng nhận danh sách itemIds (tối đa 500). Chỉ thợ cắt được giao dự án, dự án phải ở PRODUCTION_CONFIRMED. Dòng đã isCut = true được bỏ qua. Mọi itemId phải thuộc dự án, nếu không trả 400 và không đổi gì.',
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiBody({ type: BulkItemIdsDto })
  @ApiResponse({
    status: 201,
    description: 'Đã cập nhật',
    schema: {
      example: {
        success: true,
        data: { message: 'Đã cập nhật trạng thái cắt', updatedLines: 8, alreadyCutLines: 2, remainingUncutLines: 14 },
      },
    },
  })
  @ApiResponse({ status: 400, description: 'Dự án không ở PRODUCTION_CONFIRMED hoặc itemId không thuộc dự án' })
  @ApiForbiddenResponse({ description: 'Thợ cắt không được giao dự án này' })
  bulkMarkCut(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: BulkItemIdsDto,
    @CurrentUser() user: User,
  ) {
    return this.cutListService.bulkMarkCutItems(projectId, dto, user.id)
  }

  // -------------------------------------------------------------------------
  // POST /projects/:projectId/cut-list/items/bulk-qc-pass  -  QC đạt nhiều thanh  [MỚI]
  // -------------------------------------------------------------------------
  @ApiTags('Luồng 3: Sản xuất & QC')
  @Post('items/bulk-qc-pass')
  @Roles(UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[QC] Duyệt ĐẠT nhiều dòng thanh đã cắt trong 1 lần gọi',
    description:
      'Chỉ cho các dòng thợ cắt đã đánh dấu isCut = true; dự án phải ở PRODUCTION_CONFIRMED. Thanh lỗi thì dùng PATCH /cut-list/items/{itemId}/qc (bắt buộc lý do + ảnh). Ghi 1 biên bản QC tổng. Khi allCutQcPassed = true, gọi POST /projects/{id}/qc/cutting để chuyển MANUFACTURING.',
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiBody({ type: BulkItemIdsDto })
  @ApiResponse({
    status: 201,
    description: 'Đã duyệt đạt',
    schema: {
      example: {
        success: true,
        data: {
          message: 'Đã duyệt đạt 8 dòng thanh',
          passedLines: 8,
          qcTicketId: 'ticket-uuid',
          remainingNotPassedLines: 4,
          allCutQcPassed: false,
        },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'Dự án không ở PRODUCTION_CONFIRMED, itemId không thuộc dự án hoặc có thanh chưa cắt',
  })
  bulkQcPass(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: BulkItemIdsDto,
    @CurrentUser() user: User,
  ) {
    return this.cutListService.bulkQcPassCutItems(projectId, dto, user.id)
  }

  // -------------------------------------------------------------------------
  // PATCH /projects/:projectId/cut-list/:itemId/cut-status  -  Thợ cắt đánh dấu 1 thanh đã cắt
  // -------------------------------------------------------------------------
  @ApiTags('Luồng 3: Sản xuất & QC')
  @Patch(':itemId/cut-status')
  @Roles(UserRole.WORKSHOP_FABRICATOR)
  @ApiOperation({
    summary: '[THỢ CẮT] Đánh dấu một mã thanh đã cắt xong',
    description:
      'Chỉ thợ cắt được phân công mới cập nhật được, khi dự án ở PRODUCTION_CONFIRMED. itemId lấy từ GET /cut-list/items. Một DoorCutItem có thể đại diện nhiều thanh cùng pieceLabel; isCut=true đánh dấu toàn bộ quantity của dòng đó đã cắt (ghi cutAt, cutById). Thanh từng bị QC trả về: cắt lại xong thì qcStatus về PENDING để QC kiểm lại. Chỉ cho đánh dấu hoàn tất, không hỗ trợ bỏ trạng thái.',
  })
  @ApiBody({ type: MarkCutItemCompleteDto, examples: { completed: { value: { isCut: true } } } })
  @ApiResponse({ status: 200, description: 'Đã đánh dấu thanh/dòng thanh cắt xong' })
  @ApiResponse({ status: 400, description: 'Project không ở PRODUCTION_CONFIRMED hoặc isCut không phải true' })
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
  // PATCH /projects/:projectId/cut-list/items/:itemId/qc  -  QC 1 thanh  [MỚI]
  // -------------------------------------------------------------------------
  @ApiTags('Luồng 3: Sản xuất & QC')
  @Patch('items/:itemId/qc')
  @Roles(UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[QC] Duyệt từng dòng thanh đã cắt (đạt / lỗi kèm ảnh minh chứng)',
    description: `
QC đối chiếu thực tế bằng thước với \`cutLengthMm\` / góc cắt của dòng thanh. Dự án phải ở \`PRODUCTION_CONFIRMED\`; dòng phải đã được thợ cắt đánh dấu \`isCut = true\`.

- **Đạt** (\`isPassed = true\`): \`qcStatus = PASSED\`.
- **Lỗi** (\`isPassed = false\`): bắt buộc \`failReason\` + \`evidenceKeys\` (ảnh upload trước bằng \`POST /projects/{id}/qc/evidence?category=cutting\`). Dòng chuyển \`qcStatus = REJECTED\`, \`isCut = false\`, \`reworkCount + 1\` để thợ cắt cắt lại; cắt lại xong thợ cắt đánh dấu lại, dòng về \`PENDING\` chờ QC kiểm lại.

Mỗi lần ghi 1 biên bản QC (\`QcTicket\`, \`stage = CUTTING_INSPECTION\`, \`cutItemId\`). Response có \`allCutQcPassed\`; khi \`true\` thì gọi \`POST /projects/{id}/qc/cutting\` để chuyển \`MANUFACTURING\`.
    `,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiParam({ name: 'itemId', description: 'ID dòng thanh (DoorCutItem.id), lấy từ GET /cut-list/items' })
  @ApiBody({
    type: QcCutItemDto,
    examples: {
      passed: { summary: 'Thanh đạt', value: { isPassed: true } },
      failed: {
        summary: 'Thanh lỗi',
        value: {
          isPassed: false,
          failReason: 'Thanh D01-KBĐ dài hơn cut-list 5 mm',
          evidenceKeys: ['projects/project-uuid/qc/cutting/image-uuid.jpg'],
        },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Đã ghi nhận QC thanh',
    schema: {
      example: {
        success: true,
        data: {
          message: 'Thanh D01-KBĐ đạt',
          itemId: SAMPLE_ITEM_ID,
          qcStatus: 'PASSED',
          qcTicketId: 'ticket-uuid',
          remainingNotPassedLines: 5,
          allCutQcPassed: false,
        },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'Dự án không ở PRODUCTION_CONFIRMED, thanh chưa cắt, thiếu lý do/ảnh hoặc ảnh không thuộc project',
  })
  @ApiResponse({ status: 404, description: 'Không tìm thấy dự án hoặc thanh' })
  @ApiResponse({ status: 409, description: 'Thanh vừa bị thay đổi' })
  qcCutItem(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() dto: QcCutItemDto,
    @CurrentUser() user: User,
  ) {
    return this.cutListService.qcCutItem(projectId, itemId, dto, user.id)
  }

  // -------------------------------------------------------------------------
  // PATCH /projects/:projectId/cut-list/doors/:doorId/assembled  -  Thợ lắp báo ráp xong 1 bộ cửa  [MỚI]
  // -------------------------------------------------------------------------
  @ApiTags('Luồng 3: Sản xuất & QC')
  @Patch('doors/:doorId/assembled')
  @Roles(UserRole.ON_SITE_INSTALLER)
  @ApiOperation({
    summary: '[THỢ LẮP] Báo đã ráp xong khung của một bộ cửa (chờ QC khung)',
    description:
      'Chỉ thợ được giao ĐÚNG bộ cửa này (POST /door-assignments/projects/{id}/frame) và đã bấm bắt đầu (POST /projects/work-tasks/{taskId}/start), dự án ở MANUFACTURING. Mọi dòng thanh của bộ cửa phải đã cắt và QC đạt. Đánh dấu isAssembled = true cho cả bộ (ghi assembledAt, assembledById). Bộ từng bị QC khung trả về (REJECTED): ráp lại xong thì frameQcStatus về PENDING để QC kiểm lại. Bộ đã QC khung đạt không ráp lại được. doorId lấy từ GET /cut-list/ready-for-assembly.',
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiParam({ name: 'doorId', description: 'ID bộ cửa (UUID), lấy từ GET /cut-list/ready-for-assembly' })
  @ApiResponse({
    status: 200,
    description: 'Đã đánh dấu ráp xong',
    schema: {
      example: {
        success: true,
        data: {
          message: 'Đã đánh dấu ráp xong bộ cửa D1, chờ QC khung',
          doorId: SAMPLE_DOOR_ID,
          doorCode: 'D1',
          assembledLines: 5,
          frameQcStatus: 'PENDING',
        },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'Dự án không ở MANUFACTURING, bộ cửa còn thanh chưa cắt/QC đạt hoặc đã QC khung đạt',
  })
  @ApiForbiddenResponse({ description: 'Bộ cửa chưa được giao cho thợ này hoặc thợ chưa bấm bắt đầu' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy dự án hoặc bộ cửa' })
  markDoorAssembled(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('doorId', ParseUUIDPipe) doorId: string,
    @CurrentUser() user: User,
  ) {
    return this.cutListService.markDoorAssembled(projectId, doorId, user.id)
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
phần hỏng (\`trimMm\`) qua \`PATCH /cut-list/{ruleId}/trim\`, kể cả cây tốt (nhập \`trimMm = 0\`). Thợ cắt chỉ xem được dự án được giao.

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
    description:
      'Tài khoản không phải SHOP_OWNER, WORKSHOP_FABRICATOR hoặc QC_INSPECTOR; hoặc thợ cắt không được giao dự án này',
    schema: errorSchema(403, FORBIDDEN_MESSAGE, `${BASE_PATH}/inspection`),
  })
  @ApiResponse({
    status: 404,
    description: PROJECT_NOT_FOUND,
    schema: errorSchema(404, PROJECT_NOT_FOUND, `${BASE_PATH}/inspection`),
  })
  getInspection(@Param('projectId', ParseUUIDPipe) projectId: string, @CurrentUser() user: User) {
    return this.cutListService.getInspection(projectId, user.id, user.role)
  }

  // -------------------------------------------------------------------------
  // GET /projects/:projectId/cut-list/qc-inspection  -  Tình trạng QC duyệt kiểm cây nhôm
  // -------------------------------------------------------------------------
  @Get('qc-inspection')
  @Roles(UserRole.SHOP_OWNER, UserRole.WORKSHOP_FABRICATOR, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / THỢ CẮT / QC] Xem QC đã duyệt việc thợ cắt kiểm tra cây nhôm chưa',
    description: `
Trả tình trạng QC theo **từng loại cây** (chỉ có nghĩa khi dự án đang \`QUOTED\`, xem \`applicable\`). Thợ cắt chỉ xem được dự án được giao.

Mỗi loại cây có:
- \`isInspected\`: thợ cắt đã kiểm tra chưa. QC chỉ duyệt được khi \`canQc = true\` (dự án QUOTED và thợ cắt đã kiểm).
- \`qcStatus\`: \`PENDING\` | \`PASSED\` | \`REJECTED\`. Nếu thợ cắt kiểm lại **sau** lần QC gần nhất thì kết quả QC cũ mất hiệu lực, trả \`PENDING\` và \`needsReQc = true\`.
- \`qcFailReason\`: lý do QC trả về (chỉ có khi \`REJECTED\`). Thợ cắt xem để kiểm tra lại.

\`summary.allQcPassed = true\` khi mọi loại cây đều QC đạt.
    `,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiResponse({ status: 200, description: 'Tình trạng QC kiểm tra cây nhôm theo từng loại cây' })
  @ApiForbiddenResponse({
    description: 'Sai role, hoặc thợ cắt không được giao dự án này',
    schema: errorSchema(403, FORBIDDEN_MESSAGE, `${BASE_PATH}/qc-inspection`),
  })
  @ApiResponse({
    status: 404,
    description: PROJECT_NOT_FOUND,
    schema: errorSchema(404, PROJECT_NOT_FOUND, `${BASE_PATH}/qc-inspection`),
  })
  getQcInspection(@Param('projectId', ParseUUIDPipe) projectId: string, @CurrentUser() user: User) {
    return this.cutListService.getQcInspection(projectId, user.id, user.role)
  }

  // -------------------------------------------------------------------------
  // POST /projects/:projectId/cut-list/qc-inspection/bulk-pass  -  QC đạt nhiều loại cây
  // -------------------------------------------------------------------------
  @Post('qc-inspection/bulk-pass')
  @Roles(UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[QC] Duyệt ĐẠT nhiều loại cây nhôm (việc thợ cắt kiểm tra) trong 1 lần gọi',
    description:
      'Dự án phải đang QUOTED. Mọi ruleId phải đã được thợ cắt kiểm tra (isInspected = true), nếu không trả 400 và không đổi gì. Loại cây lỗi thì dùng PATCH /cut-list/{ruleId}/qc-inspection (bắt buộc lý do + ảnh). Ghi 1 biên bản QC tổng (MATERIAL_INSPECTION).',
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiBody({ type: BulkQcInspectTrimDto })
  @ApiResponse({
    status: 201,
    description: 'Đã duyệt đạt',
    schema: {
      example: {
        success: true,
        data: {
          message: 'Đã duyệt đạt 3 loại cây',
          passedProfiles: 3,
          qcTicketId: 'ticket-uuid',
          summary: {
            totalProfileTypes: 5,
            awaitingFabricator: 2,
            awaitingQc: 0,
            qcPassed: 3,
            qcRejected: 0,
            allQcPassed: false,
          },
        },
      },
    },
  })
  @ApiResponse({ status: 400, description: 'Dự án không ở QUOTED hoặc có loại cây thợ cắt chưa kiểm tra' })
  @ApiResponse({ status: 409, description: 'Thợ cắt vừa kiểm tra lại một loại cây, cần tải lại' })
  bulkQcInspectTrimPass(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: BulkQcInspectTrimDto,
    @CurrentUser() user: User,
  ) {
    return this.cutListService.bulkQcInspectTrimPass(projectId, dto, user.id)
  }

  // -------------------------------------------------------------------------
  // POST /projects/:projectId/cut-list/inspection/bulk-trim  -  Thợ cắt kiểm tra hàng loạt
  // -------------------------------------------------------------------------
  @Post('inspection/bulk-trim')
  @Roles(UserRole.WORKSHOP_FABRICATOR)
  @ApiOperation({
    summary: '[THỢ CẮT] Kiểm tra NHIỀU loại cây nhôm trong 1 lần gọi (nhập phần hỏng / xác nhận cây tốt)',
    description: `
Giống \`PATCH /cut-list/{ruleId}/trim\` nhưng gửi cả danh sách (tối đa 100 loại cây). Chỉ dùng khi dự án \`QUOTED\`,
thợ cắt được giao dự án và đã bấm bắt đầu task cắt nhôm.

- Mỗi phần tử: \`ruleId\`, \`trimMm\` (0 đến 500), \`note\` (tùy chọn). **Cây tốt gửi \`trimMm = 0\`** để được ghi là đã kiểm tra.
- \`ruleId\` không được trùng nhau trong 1 lần gửi.
- **Tất cả hoặc không có gì**: có \`ruleId\` không thuộc dự án, hoặc sau khi trừ phần hỏng có thanh dài hơn cây khả dụng thì trả lỗi và không lưu loại cây nào.
- Loại cây được kiểm tra lại thì kết quả QC cũ mất hiệu lực (\`qcStatus\` về \`PENDING\`), QC phải duyệt lại.
- Ghi 1 AuditLog tổng (\`BULK_INSPECT_ALUMINUM_TRIM\`).

### Response 201
\`{ success: true, data: { message, updatedProfiles, summary, profiles } }\`
- \`summary.allInspected = true\` khi mọi loại cây của dự án đã được kiểm tra.
- \`profiles\`: bản xem trước mới của các loại cây vừa gửi (\`totalStockBars\`, \`wastePercentage\` đã tính lại).
    `,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiBody({
    type: BulkAdjustTrimDto,
    examples: {
      'Kiểm tra nhiều cây (1 cây hỏng, các cây còn lại tốt)': {
        value: {
          items: [
            { ruleId: SAMPLE_RULE_ID, trimMm: 50, note: 'Đầu cây bị móp khi vận chuyển' },
            { ruleId: 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d', trimMm: 0 },
            { ruleId: 'a1b2c3d4-0003-7a8b-9c0d-1e2f3a4b5c6d', trimMm: 0 },
          ],
        },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description: 'Đã kiểm tra hàng loạt',
    schema: {
      example: {
        success: true,
        data: {
          message: 'Đã kiểm tra 3 loại cây',
          updatedProfiles: 3,
          summary: { totalProfileTypes: 5, inspectedProfileTypes: 3, pendingProfileTypes: 2, allInspected: false },
          profiles: SAMPLE_LIST.slice(0, 3),
        },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description:
      'Dự án không ở QUOTED, chưa bắt đầu task cắt nhôm, ruleId trùng, trimMm ngoài 0-500 hoặc có thanh dài hơn cây khả dụng',
  })
  @ApiForbiddenResponse({
    description: 'Không phải WORKSHOP_FABRICATOR hoặc không được giao dự án này',
    schema: errorSchema(403, NOT_ASSIGNED_MESSAGE, `${BASE_PATH}/inspection/bulk-trim`),
  })
  @ApiResponse({ status: 404, description: 'Không tìm thấy dự án hoặc có loại cây không thuộc dự án' })
  @ApiResponse({ status: 409, description: 'Dự án vừa được chủ xưởng chốt sản xuất' })
  bulkAdjustTrim(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: BulkAdjustTrimDto,
    @CurrentUser() user: User,
  ) {
    return this.cutListService.bulkAdjustTrim(projectId, dto, user.id)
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
| Trạng thái | SHOP_OWNER | WORKSHOP_FABRICATOR (được giao) / QC_INSPECTOR |
|---|---|---|
| \`SURVEYING\` | 400 | 400 |
| \`QUOTED\` | Xem được, trả **bản xem trước** (\`isPreview = true\`, \`id = null\`) | 400 |
| \`PRODUCTION_CONFIRMED\` | Xem được (sơ đồ đã lưu) | Xem được |
| \`MANUFACTURING\` trở đi | Xem được (sơ đồ đã lưu) | 400 |

> Thợ cắt và QC **chỉ** xem được chi tiết khi dự án đang \`PRODUCTION_CONFIRMED\`. Thợ cắt không được giao dự án trả 403.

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
    description:
      'Tài khoản không phải SHOP_OWNER, WORKSHOP_FABRICATOR hoặc QC_INSPECTOR; hoặc thợ cắt không được giao dự án này',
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
    return this.cutListService.findOne(projectId, ruleId, user.id, user.role)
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
| Trạng thái khác | Trả 400. Giá trị đã nhập khi QUOTED tiếp tục được dùng cho sơ đồ. |

### Điều kiện
- Tài khoản role \`WORKSHOP_FABRICATOR\` và **được chủ xưởng giao dự án này** (\`assign-fabricator\`). Không được giao trả 403.
- Nếu sau khi trừ phần hỏng mà có thanh dài hơn cây khả dụng thì trả 400 và **không lưu**.

### Đánh dấu đã kiểm tra (server tự làm)
Mỗi lần gọi thành công, hệ thống **tự động** ghi vào \`ProjectProfileTrim\`: \`isInspected = true\`, \`inspectedAt\` (thời điểm gọi) và \`inspectorId\` (lấy từ JWT) cho loại cây này,
**kể cả khi \`trimMm = 0\`** (cây tốt).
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
    description: 'Đã chạy lại. Trả bản xem trước mới của loại cây (isPreview = true).',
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
    description: 'Không tìm thấy dự án, hoặc loại cây này không nằm trong danh sách cây cần cắt',
    schema: errorSchema(404, PLAN_NOT_FOUND, `${BASE_PATH}/${SAMPLE_RULE_ID}/trim`),
  })
  @ApiResponse({
    status: 409,
    description: 'Dự án vừa được chủ xưởng chốt sản xuất',
    schema: errorSchema(
      409,
      'Trạng thái dự án vừa thay đổi, hãy tải lại và thử lại',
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
  // PATCH /projects/:projectId/cut-list/:ruleId/qc-inspection  -  QC duyệt 1 loại cây
  // -------------------------------------------------------------------------
  @Patch(':ruleId/qc-inspection')
  @Roles(UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[QC] Duyệt việc thợ cắt kiểm tra 1 loại cây nhôm (đạt / lỗi kèm ảnh minh chứng)',
    description: `
Dùng khi dự án còn **\`QUOTED\`**, sau khi thợ cắt đã kiểm tra loại cây này (\`PATCH /cut-list/{ruleId}/trim\`). QC đối chiếu cây thực tế trong kho với \`trimMm\` thợ cắt đã nhập.

- **Đạt** (\`isPassed = true\`): \`qcStatus = PASSED\`.
- **Lỗi** (\`isPassed = false\`): bắt buộc \`failReason\` + \`evidenceKeys\` (ảnh upload trước bằng \`POST /projects/{id}/qc/evidence?category=cutting\`). Loại cây chuyển \`qcStatus = REJECTED\`, thợ cắt kiểm tra lại bằng \`PATCH /cut-list/{ruleId}/trim\`, sau đó cần QC lại.

Mỗi lần ghi 1 biên bản QC (\`QcTicket\`, \`stage = MATERIAL_INSPECTION\`).
Nếu thợ cắt vừa kiểm lại trong lúc QC đang bấm thì trả 409 (tải lại rồi QC lại).
    `,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiParam({ name: 'ruleId', description: 'ID loại cây (UUID), lấy từ GET /cut-list/qc-inspection' })
  @ApiBody({
    type: QcInspectTrimDto,
    examples: {
      passed: { summary: 'Kiểm tra đúng', value: { isPassed: true } },
      failed: {
        summary: 'Kiểm tra sai / thiếu',
        value: {
          isPassed: false,
          failReason: 'Cây C3303 còn cong đầu nhưng thợ nhập trim 0mm',
          evidenceKeys: ['projects/project-uuid/qc/cutting/image-uuid.jpg'],
        },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Đã ghi nhận QC',
    schema: {
      example: {
        success: true,
        data: {
          message: 'QC đạt kiểm tra cây C3303',
          ruleId: SAMPLE_RULE_ID,
          profileCode: 'C3303',
          qcStatus: 'PASSED',
          qcTicketId: 'ticket-uuid',
          summary: {
            totalProfileTypes: 5,
            awaitingFabricator: 2,
            awaitingQc: 1,
            qcPassed: 2,
            qcRejected: 0,
            allQcPassed: false,
          },
        },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'Dự án không ở QUOTED, thợ cắt chưa kiểm loại cây này, thiếu lý do/ảnh hoặc ảnh không thuộc project',
  })
  @ApiResponse({ status: 404, description: PROJECT_NOT_FOUND })
  @ApiResponse({ status: 409, description: 'Thợ cắt vừa cập nhật loại cây này' })
  qcInspectTrim(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('ruleId', ParseUUIDPipe) ruleId: string,
    @Body() dto: QcInspectTrimDto,
    @CurrentUser() user: User,
  ) {
    return this.cutListService.qcInspectTrim(projectId, ruleId, dto, user.id)
  }

  // -------------------------------------------------------------------------
  // POST /projects/:projectId/cut-list/reset-settings  -  Reset về mặc định
  // -------------------------------------------------------------------------
  @Post('reset-settings')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Reset sơ đồ cắt về mặc định (lưỡi cưa 3mm, số dư theo danh mục, phần hỏng 0mm)',
    description: `
Chỉ dùng khi dự án **đang \`QUOTED\`** (không đổi trạng thái). Dùng khi chỉnh thử không ưng:
- Xóa mọi \`kerfMm\` / \`pieceAllowanceMm\` chủ xưởng đã chỉnh: lưỡi cưa về **3mm**, số dư về giá trị trong danh mục cây nhôm.
- Đưa phần hỏng (\`trimMm\`) thợ cắt đã nhập của **mọi loại cây** về **0mm**.
- **Xóa toàn bộ kết quả kiểm tra**: mọi loại cây về \`isInspected = false\` (thợ cắt phải kiểm tra lại từng cây) và \`qcStatus = PENDING\` (QC phải duyệt lại từng cây). Chưa kiểm tra và duyệt lại xong thì **không chốt sản xuất được**.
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
    summary: '[CHỦ XƯỞNG] Chỉnh thông số / chiến lược tối ưu của 1 loại cây, hệ thống chạy lại thuật toán',
    description: `
Dùng khi dự án còn **\`QUOTED\`**, sau khi xem bản xem trước (\`GET /cut-list\`) thấy hao phí lớn.
Chỉ gửi field cần đổi, ít nhất một trong các field sau:
- \`kerfMm\`: bề dày lưỡi cưa (0 đến 10, tối đa 1 chữ số thập phân). Mặc định 3. Đầu cắt 45° hao thêm 1,2mm.
- \`pieceAllowanceMm\`: số dư mong muốn cuối mỗi cây (0 đến 1000). **Chỉ dùng khi chọn \`PRIORITIZE_REUSABLE_OFFCUTS\`**, \`MIN_STOCK_BARS\` bỏ qua số này.
- \`optimizationStrategy\`: cả 2 chiến lược đều xếp ra **cùng số cây ít nhất**, chỉ khác cách tính hao phí:
  - \`MIN_STOCK_BARS\`: mọi đoạn dư cuối cây đều tính vào hao phí.
  - \`PRIORITIZE_REUSABLE_OFFCUTS\`: đoạn dư **>= \`pieceAllowanceMm\`** là phôi giữ lại (\`isReusableOffcut = true\`, không tính hao phí); đoạn dư **< \`pieceAllowanceMm\`** mới tính vào hao phí. \`pieceAllowanceMm = 0\` thì chạy y hệt \`MIN_STOCK_BARS\`.

### Lưu ý
- Số này áp dụng **riêng cho loại cây trên URL trong dự án này**, không đổi danh mục cây nhôm và không ảnh hưởng dự án khác.
- Hệ thống chạy thử thuật toán với số mới, hợp lệ mới lưu. Phần hỏng thợ cắt đã nhập (\`trimMm\`) được giữ nguyên.
- Chỉnh được nhiều lần, nhiều loại cây. Khi chủ xưởng chốt sản xuất (\`POST /cut-list/confirm-production\`), hệ thống dùng đúng các số này.
- Muốn bỏ hết số đã chỉnh thì gọi \`POST /cut-list/reset-settings\`.

### Response 200
Bản xem trước mới của loại cây (\`isPreview = true\`), cùng cấu trúc API chi tiết. \`kerfMm\`, \`pieceAllowanceMm\`, \`totalStockBars\`, \`wastePercentage\` là số sau khi tính lại.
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
      'Chọn chiến lược': { value: { optimizationStrategy: 'PRIORITIZE_REUSABLE_OFFCUTS', pieceAllowanceMm: 500 } },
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
