import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Type,
  UseGuards,
} from '@nestjs/common'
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
import { AluminumProfilesService } from './aluminum-profiles.service'
import { CreateAluminumProfileDto } from './dto/create-aluminum-profile.dto'
import { UpdateAluminumProfileDto } from './dto/update-aluminum-profile.dto'
import { FilterAluminumProfileDto } from './dto/filter-aluminum-profile.dto'
import { ProfileUsageStatisticsQueryDto } from './dto/profile-usage-statistics-query.dto'

import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { Roles } from '../../common/decorators/roles.decorator'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import {
  AluminumProfileEnvelopeDto,
  AluminumProfileListEnvelopeDto,
  DeleteAluminumProfileEnvelopeDto,
} from './dto/aluminum-profile-response.dto'

// =========================================================================
// Dữ liệu mẫu cho Swagger (FE đọc là biết response thật trông thế nào)
// =========================================================================
const SAMPLE_ID = 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d'
const SAMPLE_TIME = '2026-10-20T08:30:00.000Z'

/** Cánh cửa đi mở trong: 2 đứng + 2 ngang */
const SAMPLE_SASH = {
  id: SAMPLE_ID,
  profileCode: 'C3303',
  profileName: 'Cánh cửa đi mở trong',
  system: 'XINGFA_65',
  customSystemName: null,
  standardLengthMm: 5800,
  doorType: 'CASEMENT_DOOR',
  role: 'SASH',
  supportedSwing: 'IN',
  verticalQty: 2,
  horizontalQty: 2,
  pieceAllowanceMm: 700,
  createdAt: SAMPLE_TIME,
  updatedAt: SAMPLE_TIME,
}

/** Khung bao cửa đi: 2 đứng + 1 ngang (không có ngưỡng dưới) */
const SAMPLE_FRAME = {
  id: 'b2c3d4e5-f6a7-8b9c-0d1e-2f3a4b5c6d7e',
  profileCode: 'C3328',
  profileName: 'Khung bao cửa đi',
  system: 'XINGFA_65',
  customSystemName: null,
  standardLengthMm: 5800,
  doorType: 'CASEMENT_DOOR',
  role: 'FRAME',
  supportedSwing: 'NONE',
  verticalQty: 2,
  horizontalQty: 1,
  pieceAllowanceMm: 0,
  createdAt: SAMPLE_TIME,
  updatedAt: SAMPLE_TIME,
}

/** Hệ nhôm khác: có customSystemName + chiều dài tự khai báo */
const SAMPLE_OTHER_SYSTEM = {
  id: 'c3d4e5f6-a7b8-9c0d-1e2f-3a4b5c6d7e8f',
  profileCode: 'X100-01',
  profileName: 'Cánh cửa đi mở ngoài',
  system: 'OTHER_SYSTEM',
  customSystemName: 'Xingfa 100 Biệt Thự',
  standardLengthMm: 6000,
  doorType: 'CASEMENT_DOOR',
  role: 'SASH',
  supportedSwing: 'OUT',
  verticalQty: 2,
  horizontalQty: 2,
  pieceAllowanceMm: 400,
  createdAt: SAMPLE_TIME,
  updatedAt: SAMPLE_TIME,
}

/** Schema thành công: giữ model (tab Schema) + hiện ví dụ thật (tab Example Value) */
const successSchema = (envelope: Type<unknown>, example: unknown) => ({
  allOf: [{ $ref: getSchemaPath(envelope) }],
  example,
})

/** Ví dụ lỗi theo đúng format HttpExceptionFilter */
const errorSchema = (statusCode: number, message: string | string[], path: string) => ({
  example: { success: false, statusCode, message, timestamp: SAMPLE_TIME, path },
})

const FORBIDDEN_MESSAGE = 'Tài khoản không đủ quyền thực hiện hành động này'
const NOT_FOUND_MESSAGE = 'Không tìm thấy loại cây nhôm'
const BASE_PATH = '/api/v1/aluminum-profiles'

@ApiTags('Master Data: Cây Nhôm Xưởng Hay Dùng (Aluminum Profiles)')
@ApiExtraModels(AluminumProfileEnvelopeDto, AluminumProfileListEnvelopeDto, DeleteAluminumProfileEnvelopeDto)
@Controller('aluminum-profiles')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
@ApiUnauthorizedResponse({
  description: 'Chưa đăng nhập, token sai/hết hạn hoặc tài khoản đã bị khóa',
  schema: errorSchema(401, 'Unauthorized', BASE_PATH),
})
export class AluminumProfilesController {
  constructor(private readonly aluminumProfilesService: AluminumProfilesService) {}

  // -----------------------------------------------------------------------
  // POST /aluminum-profiles
  // -----------------------------------------------------------------------
  @Post()
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Thêm loại cây nhôm xưởng hay dùng',
    description: `
### Ý nghĩa
Mỗi bản ghi cho biết: với **hệ nhôm + loại cửa + vai trò (khung/cánh) + hướng mở** thì dùng cây nào, và 1 bộ cần bao nhiêu thanh.

### Request
| Field | Bắt buộc | Ghi chú |
|---|---|---|
| \`profileCode\` | Có | Duy nhất toàn hệ thống, tự trim + viết hoa (\`c3303\` thành \`C3303\`) |
| \`profileName\` | Có | Tên hiển thị |
| \`system\` | Không | \`XINGFA_65\` (mặc định) hoặc \`OTHER_SYSTEM\` |
| \`customSystemName\` | Có nếu \`OTHER_SYSTEM\` | Bị bỏ qua và trả \`null\` nếu \`XINGFA_65\` |
| \`standardLengthMm\` | Có nếu \`OTHER_SYSTEM\` | \`XINGFA_65\` mặc định **5800** |
| \`doorType\` | Có | \`CASEMENT_DOOR\` / \`CASEMENT_WINDOW\` / \`FIXED_WINDOW\` |
| \`role\` | Có | \`FRAME\` (khung bao) / \`SASH\` (cánh). \`FIXED_WINDOW\` không được \`SASH\` |
| \`supportedSwing\` | Có | \`IN\` / \`OUT\` / \`NONE\` (dùng chung) |
| \`pieceAllowanceMm\` | Không | Số dư chừa lại cho mỗi cây nhôm (mm), từ 0 đến 1000, mặc định **0** |

Gửi field lạ (kể cả \`verticalQty\`, \`horizontalQty\`) sẽ bị lỗi **400**.

### Số thanh cho 1 bộ (server tự tính, KHÔNG truyền)
- Khung bao cửa đi (\`CASEMENT_DOOR\` + \`FRAME\`): **2 đứng + 1 ngang** (\`horizontalQty = 1\`).
- Các loại còn lại: **2 đứng + 2 ngang** (\`horizontalQty = 2\`).

### Response 201
\`{ success: true, data: {...} }\`. Các field \`id\`, \`createdAt\`, \`updatedAt\`, \`verticalQty\`, \`horizontalQty\` do server sinh. \`standardLengthMm\` và \`pieceAllowanceMm\` trả về dạng **số**, ngày giờ dạng chuỗi ISO 8601.
    `,
  })
  @ApiBody({
    type: CreateAluminumProfileDto,
    examples: {
      'Cánh cửa đi mở trong (Xingfa 65)': {
        value: {
          profileCode: 'C3303',
          profileName: 'Cánh cửa đi mở trong',
          system: 'XINGFA_65',
          doorType: 'CASEMENT_DOOR',
          role: 'SASH',
          supportedSwing: 'IN',
          pieceAllowanceMm: 700,
        },
      },
      'Khung bao cửa đi (tự ra 2 đứng + 1 ngang)': {
        value: {
          profileCode: 'C3328',
          profileName: 'Khung bao cửa đi',
          system: 'XINGFA_65',
          doorType: 'CASEMENT_DOOR',
          role: 'FRAME',
          supportedSwing: 'NONE',
        },
      },
      'Hệ nhôm khác (OTHER_SYSTEM)': {
        value: {
          profileCode: 'X100-01',
          profileName: 'Cánh cửa đi mở ngoài',
          system: 'OTHER_SYSTEM',
          customSystemName: 'Xingfa 100 Biệt Thự',
          standardLengthMm: 6000,
          doorType: 'CASEMENT_DOOR',
          role: 'SASH',
          supportedSwing: 'OUT',
          pieceAllowanceMm: 400,
        },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description: 'Tạo thành công. Trả về bản ghi vừa tạo (có verticalQty/horizontalQty do server tính).',
    schema: successSchema(AluminumProfileEnvelopeDto, { success: true, data: SAMPLE_SASH }),
  })
  @ApiResponse({
    status: 400,
    description:
      'Dữ liệu không hợp lệ. `message` là **chuỗi** (lỗi nghiệp vụ) hoặc **mảng chuỗi** (lỗi validate từng field). Các trường hợp: thiếu customSystemName khi OTHER_SYSTEM; OTHER_SYSTEM thiếu standardLengthMm; FIXED_WINDOW + SASH; pieceAllowanceMm ngoài 0-1000; enum sai; gửi field lạ như verticalQty.',
    schema: errorSchema(400, 'Khi system là OTHER_SYSTEM, bắt buộc phải truyền customSystemName!', BASE_PATH),
  })
  @ApiForbiddenResponse({
    description: 'Tài khoản không phải SHOP_OWNER',
    schema: errorSchema(403, FORBIDDEN_MESSAGE, BASE_PATH),
  })
  @ApiResponse({
    status: 409,
    description: 'Mã cây nhôm (profileCode) đã tồn tại',
    schema: errorSchema(409, "Mã cây nhôm 'C3303' đã tồn tại trong hệ thống!", BASE_PATH),
  })
  create(@Body() dto: CreateAluminumProfileDto, @CurrentUser() user: User) {
    return this.aluminumProfilesService.create(dto, user.id)
  }

  // -----------------------------------------------------------------------
  // GET /aluminum-profiles
  // -----------------------------------------------------------------------
  @Get()
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Danh sách loại cây nhôm',
    description: `
Chỉ **SHOP_OWNER** được dùng. Tài khoản khác trả 403.

### Query (tất cả tùy chọn, kết hợp được với nhau)
- \`system\`, \`doorType\`, \`role\`, \`supportedSwing\`: lọc đúng giá trị enum.
- \`keyword\`: tìm gần đúng, không phân biệt hoa thường, theo \`profileCode\` hoặc \`profileName\`.

### Response 200
\`{ success: true, data: [...] }\`
- Không có bản ghi khớp: \`data = []\` (vẫn là 200, **không phải 404**).
- Không phân trang, trả toàn bộ.
- Sắp xếp theo hệ nhôm, loại cửa, vai trò, rồi mã cây.
    `,
  })
  @ApiResponse({
    status: 200,
    description: 'Danh sách loại cây nhôm (có thể là mảng rỗng)',
    schema: successSchema(AluminumProfileListEnvelopeDto, {
      success: true,
      data: [SAMPLE_FRAME, SAMPLE_SASH, SAMPLE_OTHER_SYSTEM],
    }),
  })
  @ApiResponse({
    status: 400,
    description: 'Giá trị enum trong query không hợp lệ. `message` là mảng chuỗi.',
    schema: errorSchema(
      400,
      ['doorType must be one of the following values: CASEMENT_DOOR, CASEMENT_WINDOW, FIXED_WINDOW'],
      `${BASE_PATH}?doorType=abc`,
    ),
  })
  @ApiForbiddenResponse({
    description: 'Tài khoản không phải SHOP_OWNER',
    schema: errorSchema(403, FORBIDDEN_MESSAGE, BASE_PATH),
  })
  findAll(@Query() filter: FilterAluminumProfileDto) {
    return this.aluminumProfilesService.findAll(filter)
  }

  // -----------------------------------------------------------------------
  // GET /aluminum-profiles/statistics/usage  (PHẢI đứng trước GET :id)
  // -----------------------------------------------------------------------
  @Get('statistics/usage')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Thống kê loại cây nhôm được dùng nhiều nhất trong các dự án',
    description: `
Tính trên các dự án **đã chốt sản xuất** (MANUFACTURING trở đi, không tính CANCELLED), dữ liệu từ chi tiết cắt (\`DoorCutItem\`) và sơ đồ cắt (\`CutListPlan\`). Dự án QUOTED chỉ có bản xem trước nên không tính.

### Query (tùy chọn)
- \`sortBy\`: \`STOCK_BARS\` (mặc định, số cây nguyên xuất kho) | \`PIECES\` (số thanh cắt) | \`PROJECTS\` (số dự án dùng).
- \`limit\`: số loại cây trả về, 1-100, mặc định 20.
- \`startDate\`, \`endDate\`: lọc theo ngày chốt sản xuất (YYYY-MM-DD).

### Response 200
\`{ success: true, data: { sortBy, summary, mostUsed, items[] } }\`. Mỗi item có rank, mã cây, số dự án dùng (kèm tối đa 10 mã dự án), tổng thanh, tổng chiều dài cắt, tổng cây xuất kho, % trên tổng cây, % hao hụt trung bình.
    `,
  })
  @ApiResponse({ status: 200, description: 'Thống kê loại cây nhôm theo mức độ sử dụng' })
  @ApiResponse({ status: 400, description: 'Query không hợp lệ (sortBy, limit, ngày)' })
  @ApiForbiddenResponse({
    description: 'Tài khoản không phải SHOP_OWNER',
    schema: errorSchema(403, FORBIDDEN_MESSAGE, `${BASE_PATH}/statistics/usage`),
  })
  getUsageStatistics(@Query() query: ProfileUsageStatisticsQueryDto) {
    return this.aluminumProfilesService.getUsageStatistics(query)
  }

  // -----------------------------------------------------------------------
  // GET /aluminum-profiles/:id
  // -----------------------------------------------------------------------
  @Get(':id')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Xem chi tiết 1 loại cây nhôm theo ID',
    description: 'Chỉ **SHOP_OWNER** được dùng. Trả về 1 bản ghi, bọc trong `{ success: true, data: {...} }`.',
  })
  @ApiParam({ name: 'id', description: 'ID loại cây nhôm (UUID), lấy từ `data[].id` của danh sách' })
  @ApiResponse({
    status: 200,
    description: 'Chi tiết loại cây nhôm',
    schema: successSchema(AluminumProfileEnvelopeDto, { success: true, data: SAMPLE_SASH }),
  })
  @ApiResponse({
    status: 400,
    description: 'ID không phải UUID hợp lệ',
    schema: errorSchema(400, 'Validation failed (uuid is expected)', `${BASE_PATH}/abc`),
  })
  @ApiResponse({
    status: 404,
    description: NOT_FOUND_MESSAGE,
    schema: errorSchema(404, NOT_FOUND_MESSAGE, `${BASE_PATH}/${SAMPLE_ID}`),
  })
  @ApiForbiddenResponse({
    description: 'Tài khoản không phải SHOP_OWNER',
    schema: errorSchema(403, FORBIDDEN_MESSAGE, `${BASE_PATH}/${SAMPLE_ID}`),
  })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.aluminumProfilesService.findOne(id)
  }

  // -----------------------------------------------------------------------
  // PATCH /aluminum-profiles/:id
  // -----------------------------------------------------------------------
  @Patch(':id')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Cập nhật loại cây nhôm',
    description: `
Chỉ gửi các field cần đổi. Ràng buộc được kiểm tra lại trên bộ giá trị **sau khi gộp** với dữ liệu hiện có.

### Lưu ý
- Body rỗng \`{}\` vẫn trả 200 và trả lại bản ghi hiện tại (không đổi gì).
- Đổi \`system\` sang \`XINGFA_65\` thì \`customSystemName\` tự về \`null\`. Đổi sang \`OTHER_SYSTEM\` thì phải có \`customSystemName\` (gửi kèm hoặc đã có sẵn).
- **Số thanh tự tính lại:** \`verticalQty\` / \`horizontalQty\` không nhận từ client. Khi đổi \`doorType\` hoặc \`role\`, server tính lại (khung bao cửa đi = 2 đứng + 1 ngang, còn lại = 2 đứng + 2 ngang). FE dùng giá trị trong response để cập nhật giao diện.
- Đổi \`profileCode\` sẽ tự trim + viết hoa và kiểm tra trùng với cây khác.
- Đổi \`pieceAllowanceMm\` (0 đến 1000) **không tự đổi** sơ đồ cắt của dự án đã chốt (giữ giá trị đã lưu). Muốn áp dụng thì gọi \`POST /projects/{projectId}/cut-list/rebuild\` đưa dự án về \`QUOTED\`, rồi \`POST .../reset-settings\` để dùng số mới từ danh mục, và chốt lại. Dự án còn \`QUOTED\` thì bản xem trước dùng giá trị mới ngay.

### Response 200
Bản ghi sau khi cập nhật, bọc trong \`{ success: true, data: {...} }\`.
    `,
  })
  @ApiParam({ name: 'id', description: 'ID loại cây nhôm (UUID)' })
  @ApiBody({
    type: UpdateAluminumProfileDto,
    examples: {
      'Đổi tên cây': {
        value: { profileName: 'Cánh cửa đi mở trong hệ 65' },
      },
      'Đổi số dư mỗi cây': {
        value: { pieceAllowanceMm: 500 },
      },
      'Đổi thành khung bao (số thanh tự tính lại 2 đứng + 1 ngang)': {
        value: { role: 'FRAME', supportedSwing: 'NONE' },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Cập nhật thành công, trả về bản ghi mới',
    schema: successSchema(AluminumProfileEnvelopeDto, {
      success: true,
      data: { ...SAMPLE_SASH, profileName: 'Cánh cửa đi mở trong hệ 65' },
    }),
  })
  @ApiResponse({
    status: 400,
    description:
      'Dữ liệu không hợp lệ: ID sai định dạng UUID, enum sai, field lạ, pieceAllowanceMm ngoài 0-1000, hoặc vi phạm ràng buộc nghiệp vụ sau khi gộp (OTHER_SYSTEM thiếu customSystemName, FIXED_WINDOW + SASH).',
    schema: errorSchema(
      400,
      'Vách FIXED_WINDOW không có cánh, không thể khai báo role = SASH!',
      `${BASE_PATH}/${SAMPLE_ID}`,
    ),
  })
  @ApiForbiddenResponse({
    description: 'Tài khoản không phải SHOP_OWNER',
    schema: errorSchema(403, FORBIDDEN_MESSAGE, `${BASE_PATH}/${SAMPLE_ID}`),
  })
  @ApiResponse({
    status: 404,
    description: NOT_FOUND_MESSAGE,
    schema: errorSchema(404, NOT_FOUND_MESSAGE, `${BASE_PATH}/${SAMPLE_ID}`),
  })
  @ApiResponse({
    status: 409,
    description: 'profileCode mới đã được cây khác sử dụng',
    schema: errorSchema(409, "Mã cây nhôm 'C3328' đã được sử dụng", `${BASE_PATH}/${SAMPLE_ID}`),
  })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAluminumProfileDto, @CurrentUser() user: User) {
    return this.aluminumProfilesService.update(id, dto, user.id)
  }

  // -----------------------------------------------------------------------
  // DELETE /aluminum-profiles/:id
  // -----------------------------------------------------------------------
  @Delete(':id')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Xóa loại cây nhôm',
    description: `
Xóa hẳn khỏi hệ thống (không phải xóa mềm).

### Kiểm tra trước khi xóa
Hệ thống kiểm tra **toàn bộ dự án**:
1. Dự án đã chốt sản xuất: có sơ đồ cắt (\`CutListPlan\`) hoặc chi tiết cắt (\`DoorCutItem\`) đang dùng loại cây này.
2. Dự án \`QUOTED\`: bản xem trước sơ đồ cắt (tính tại chỗ, chưa lưu DB) có chọn loại cây này.

Nếu có dự án nào đang dùng thì trả **409** ngay, kèm danh sách mã dự án (tối đa 10). Không có dự án nào dùng thì xóa.
Muốn bỏ lượng dư của cây mà không xóa thì \`PATCH\` \`pieceAllowanceMm\` về \`0\`.

### Response 200
\`{ success: true, data: { message } }\`
    `,
  })
  @ApiParam({ name: 'id', description: 'ID loại cây nhôm (UUID)' })
  @ApiResponse({
    status: 200,
    description: 'Xóa thành công',
    schema: successSchema(DeleteAluminumProfileEnvelopeDto, {
      success: true,
      data: { message: 'Đã xóa thành công loại cây nhôm C3303' },
    }),
  })
  @ApiResponse({
    status: 400,
    description: 'ID không phải UUID hợp lệ',
    schema: errorSchema(400, 'Validation failed (uuid is expected)', `${BASE_PATH}/abc`),
  })
  @ApiForbiddenResponse({
    description: 'Tài khoản không phải SHOP_OWNER',
    schema: errorSchema(403, FORBIDDEN_MESSAGE, `${BASE_PATH}/${SAMPLE_ID}`),
  })
  @ApiResponse({
    status: 404,
    description: NOT_FOUND_MESSAGE,
    schema: errorSchema(404, NOT_FOUND_MESSAGE, `${BASE_PATH}/${SAMPLE_ID}`),
  })
  @ApiResponse({
    status: 409,
    description: 'Có dự án đang dùng loại cây này trong sơ đồ cắt (đã chốt hoặc đang QUOTED), không thể xóa',
    schema: errorSchema(
      409,
      "Không thể xóa cây nhôm 'C3303': đang được dùng trong sơ đồ cắt của 2 dự án (PRJ-2026-001, PRJ-2026-004)!",
      `${BASE_PATH}/${SAMPLE_ID}`,
    ),
  })
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    return this.aluminumProfilesService.remove(id, user.id)
  }
}
