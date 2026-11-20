/**
 * - cutlist.controller.ts - API CẮT NHÔM + CẮT / QC / RÁP TỪNG THANH
 * - Đường dẫn gốc: /api/v1/projects/:projectId/cut-list
 * ...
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

const cut = (length: number, pieceLabel: string) => ({
  length,
  pieceLabel,
  cutAngleLeft: 45,
  cutAngleRight: 45,
  lossMm: 8.4,
})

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

const successSchema = (model: Type<unknown>, example: unknown) => ({
  allOf: [{ $ref: getSchemaPath(model) }],
  example,
})
const errorSchema = (statusCode: number, message: string | string[], path: string) => ({
  example: { success: false, statusCode, message, timestamp: SAMPLE_TIME, path },
})

const FORBIDDEN_MESSAGE = 'Tài khoản không đủ quyền thực hiện hành động này'
const NOT_ASSIGNED_MESSAGE = 'Bạn không được phân công cắt nhôm cho dự án này'
const PROJECT_NOT_FOUND = 'Không tìm thấy dự án'
const PLAN_NOT_FOUND = 'Loại cây này chưa có sơ đồ cắt'

@ApiTags('Luồng 2: Cắt nhôm (Cut List)')
@ApiExtraModels(CutListPlanListEnvelopeDto, CutListPlanDetailEnvelopeDto)
@Controller('projects/:projectId/cut-list')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
@ApiUnauthorizedResponse({
  description: 'Chưa đăng nhập, token sai/hết hạn hoặc tài khoản đã bị khóa',
  schema: errorSchema(401, 'Unauthorized', BASE_PATH),
})
export class CutListController {
  constructor(private readonly cutListService: CutListService) {}

  @Post('prepare-production')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Chuẩn bị sơ đồ cắt sau khi kiểm tra cây nhôm',
    description:
      'Tối ưu và lưu sơ đồ cắt khi project đang QUOTED, nhưng không chuyển trạng thái. Chỉ POST /projects/{id}/confirm-production sau khi có tiền cọc và ảnh xác nhận khách hàng mới chuyển project sang PRODUCTION_CONFIRMED.',
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiResponse({
    status: 201,
    description: 'Đã lưu sơ đồ cắt; project vẫn ở QUOTED.',
    schema: successSchema(CutListPlanListEnvelopeDto, { success: true, data: SAMPLE_LIST }),
  })
  @ApiResponse({
    status: 400,
    description: '...',
    schema: errorSchema(
      400,
      'Chỉ chuẩn bị sơ đồ cắt khi dự án đang ở trạng thái QUOTED',
      `${BASE_PATH}/prepare-production`,
    ),
  })
  @ApiForbiddenResponse({
    description: 'Tài khoản không phải SHOP_OWNER',
    schema: errorSchema(403, FORBIDDEN_MESSAGE, `${BASE_PATH}/prepare-production`),
  })
  @ApiResponse({
    status: 404,
    description: PROJECT_NOT_FOUND,
    schema: errorSchema(404, PROJECT_NOT_FOUND, `${BASE_PATH}/prepare-production`),
  })
  @ApiResponse({
    status: 409,
    description: '...',
    schema: errorSchema(
      409,
      'Trạng thái dự án vừa thay đổi, hãy tải lại và thử lại',
      `${BASE_PATH}/prepare-production`,
    ),
  })
  prepareProduction(@Param('projectId', ParseUUIDPipe) projectId: string, @CurrentUser() user: User) {
    return this.cutListService.prepareProductionCutList(projectId, user.id)
  }

  @Get()
  @Roles(UserRole.SHOP_OWNER, UserRole.WORKSHOP_FABRICATOR, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / THỢ CẮT / QC] Danh sách các loại cây nhôm cần cắt của dự án',
    description: `...`,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiResponse({
    status: 200,
    description: '...',
    schema: successSchema(CutListPlanListEnvelopeDto, { success: true, data: SAMPLE_LIST }),
  })
  @ApiResponse({
    status: 400,
    description: 'projectId không phải UUID hợp lệ',
    schema: errorSchema(400, 'Validation failed (uuid is expected)', '/api/v1/projects/abc/cut-list'),
  })
  @ApiForbiddenResponse({
    description: '...',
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

  @ApiTags('Luồng 3: Sản xuất & QC')
  @Get('items')
  @Roles(UserRole.WORKSHOP_FABRICATOR, UserRole.QC_INSPECTOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[THỢ CẮT / QC / CHỦ XƯỞNG] Danh sách từng thanh cần cắt kèm itemId, trạng thái cắt và QC',
    description: `...`,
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

  @ApiTags('Luồng 3: Sản xuất & QC')
  @Get('ready-for-assembly')
  @Roles(UserRole.ON_SITE_INSTALLER, UserRole.SHOP_OWNER, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[THỢ LẮP / CHỦ XƯỞNG / QC] Lấy các thanh nhôm đã cắt để ráp, gom theo từng bộ cửa',
    description: `...`,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiResponse({ status: 200, description: 'Danh sách bộ cửa kèm các thanh đã cắt để ráp' })
  @ApiResponse({ status: 400, description: 'Dự án chưa ở giai đoạn lắp ráp' })
  @ApiForbiddenResponse({ description: 'Thợ lắp chưa được giao bộ cửa nào ở dự án này' })
  @ApiResponse({ status: 404, description: PROJECT_NOT_FOUND })
  async getCutItemsForAssembly(@Param('projectId', ParseUUIDPipe) projectId: string, @CurrentUser() user: User) {
    return this.cutListService.getCutItemsForAssembly(projectId, user.id, user.role)
  }

  @ApiTags('Luồng 3: Sản xuất & QC')
  @Post('items/bulk-cut-status')
  @Roles(UserRole.WORKSHOP_FABRICATOR)
  @ApiOperation({
    summary: '[THỢ CẮT] Đánh dấu NHIỀU dòng thanh đã cắt xong trong 1 lần gọi',
    description: '...',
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

  @ApiTags('Luồng 3: Sản xuất & QC')
  @Post('items/bulk-qc-pass')
  @Roles(UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[QC] Duyệt ĐẠT nhiều dòng thanh đã cắt trong 1 lần gọi',
    description: '...',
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

  @ApiTags('Luồng 3: Sản xuất & QC')
  @Patch(':itemId/cut-status')
  @Roles(UserRole.WORKSHOP_FABRICATOR)
  @ApiOperation({
    summary: '[THỢ CẮT] Đánh dấu một mã thanh đã cắt xong',
    description: '...',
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

  @ApiTags('Luồng 3: Sản xuất & QC')
  @Patch('items/:itemId/qc')
  @Roles(UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[QC] Duyệt từng dòng thanh đã cắt (đạt / lỗi kèm ảnh minh chứng)',
    description: `...`,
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

  @ApiTags('Luồng 3: Sản xuất & QC')
  @Patch('doors/:doorId/assembled')
  @Roles(UserRole.ON_SITE_INSTALLER)
  @ApiOperation({
    summary: '[THỢ LẮP] Báo đã ráp xong khung của một bộ cửa (chờ QC khung)',
    description: '...',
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

  @Get('inspection')
  @Roles(UserRole.SHOP_OWNER, UserRole.WORKSHOP_FABRICATOR, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / THỢ CẮT / QC] Xem thợ cắt đã kiểm tra cây nhôm chưa',
    description: `...`,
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
    description: '...',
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

  @Get('qc-inspection')
  @Roles(UserRole.SHOP_OWNER, UserRole.WORKSHOP_FABRICATOR, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / THỢ CẮT / QC] Xem QC đã duyệt việc thợ cắt kiểm tra cây nhôm chưa',
    description: `...`,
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

  // =========================================================================
  // CẬP NHẬT 1: POST qc-inspection/bulk-pass
  // =========================================================================
  @Post('qc-inspection/bulk-pass')
  @Roles(UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[QC] Duyệt ĐẠT nhiều loại cây nhôm (việc thợ cắt kiểm tra) trong 1 lần gọi',
    description: '...',
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiBody({
    type: BulkQcInspectTrimDto,
    examples: {
      'Duyệt đạt mọi cây của các loại': { value: { ruleIds: ['b2c3d4e5-f6a7-8b9c-0d1e-2f3a4b5c6d7e'] } },
      'Duyệt đạt từng cây': {
        value: {
          items: [{ ruleId: 'b2c3d4e5-f6a7-8b9c-0d1e-2f3a4b5c6d7e', barIndexes: [1, 2] }],
        },
      },
    },
  })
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

  @Post('inspection/bulk-trim')
  @Roles(UserRole.WORKSHOP_FABRICATOR)
  @ApiOperation({
    summary: '[THỢ CẮT] Kiểm tra NHIỀU loại cây nhôm trong 1 lần gọi (nhập phần hỏng / xác nhận cây tốt)',
    description: `...`,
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
  @ApiResponse({ status: 400, description: '...' })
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

  @Get(':ruleId')
  @Roles(UserRole.SHOP_OWNER, UserRole.WORKSHOP_FABRICATOR, UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / THỢ CẮT / QC] Chi tiết sơ đồ cắt của 1 loại cây nhôm',
    description: `...`,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiParam({ name: 'ruleId', description: 'ID loại cây (UUID), lấy từ API danh sách' })
  @ApiResponse({
    status: 200,
    description: '...',
    schema: successSchema(CutListPlanDetailEnvelopeDto, { success: true, data: SAMPLE_PLAN }),
  })
  @ApiResponse({
    status: 400,
    description: '...',
    schema: errorSchema(
      400,
      'Thợ cắt / QC chỉ xem được sơ đồ cắt chi tiết khi dự án ở PRODUCTION_CONFIRMED',
      `${BASE_PATH}/${SAMPLE_RULE_ID}`,
    ),
  })
  @ApiForbiddenResponse({
    description: '...',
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

  // =========================================================================
  // CẬP NHẬT 2: PATCH :ruleId/trim
  // =========================================================================
  @Patch(':ruleId/trim')
  @Roles(UserRole.WORKSHOP_FABRICATOR)
  @ApiOperation({
    summary: '[THỢ CẮT] Kiểm tra cây nhôm, nhập phần hỏng đã gọt bỏ của 1 loại cây (theo ruleId)',
    description: `...`,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiParam({ name: 'ruleId', description: 'ID loại cây (UUID), lấy từ API danh sách' })
  @ApiBody({
    type: AdjustTrimDto,
    examples: {
      'Kiểm tra từng cây (cây 2 méo 50mm, cây 1 và 3 tốt)': {
        value: {
          bars: [
            { barIndex: 1, trimMm: 0 },
            { barIndex: 2, trimMm: 50, note: 'Đầu cây bị móp' },
            { barIndex: 3, trimMm: 0 },
          ],
        },
      },
      'Kiểu cũ: cùng số méo cho mọi cây của loại': { value: { trimMm: 0 } },
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Đã chạy lại. Trả bản xem trước mới của loại cây (isPreview = true).',
    schema: successSchema(CutListPlanDetailEnvelopeDto, { success: true, data: SAMPLE_PREVIEW_TRIMMED }),
  })
  @ApiResponse({
    status: 400,
    description: '...',
    schema: errorSchema(
      400,
      'Chỉ nhập phần hỏng/méo của cây nhôm khi dự án đang ở QUOTED',
      `${BASE_PATH}/${SAMPLE_RULE_ID}/trim`,
    ),
  })
  @ApiForbiddenResponse({
    description: '...',
    schema: errorSchema(403, NOT_ASSIGNED_MESSAGE, `${BASE_PATH}/${SAMPLE_RULE_ID}/trim`),
  })
  @ApiResponse({
    status: 404,
    description: 'Không tìm thấy dự án, hoặc loại cây này không nằm trong danh sách cây cần cắt',
    schema: errorSchema(404, PLAN_NOT_FOUND, `${BASE_PATH}/${SAMPLE_RULE_ID}/trim`),
  })
  @ApiResponse({
    status: 409,
    description: '...',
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
    @CurrentUser() user: User,
  ) {
    return this.cutListService.adjustTrim(projectId, ruleId, dto, user.id)
  }

  // =========================================================================
  // CẬP NHẬT 3: PATCH :ruleId/qc-inspection
  // =========================================================================
  @Patch(':ruleId/qc-inspection')
  @Roles(UserRole.QC_INSPECTOR)
  @ApiOperation({
    summary: '[QC] Duyệt việc thợ cắt kiểm tra 1 loại cây nhôm (đạt / lỗi kèm ảnh minh chứng)',
    description: `...`,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiParam({ name: 'ruleId', description: 'ID loại cây (UUID), lấy từ GET /cut-list/qc-inspection' })
  @ApiBody({
    type: QcInspectTrimDto,
    examples: {
      'Duyệt đạt cây 1, 3': { value: { isPassed: true, barIndexes: [1, 3] } },
      'Trả lại cây 2': {
        value: {
          isPassed: false,
          barIndexes: [2],
          failReason: 'Cây số 2 còn cong đầu nhưng thợ nhập trim 0mm',
          evidenceKeys: ['projects/project-uuid/qc/cutting/image-uuid.jpg'],
        },
      },
      'Duyệt đạt mọi cây của loại': { value: { isPassed: true } },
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

  @Post('reset-settings')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Reset sơ đồ cắt về mặc định (lưỡi cưa 3mm, số dư theo danh mục, phần hỏng 0mm)',
    description: `...`,
  })
  @ApiParam({ name: 'projectId', description: 'ID dự án (UUID)' })
  @ApiResponse({
    status: 201,
    description: 'Đã reset và tính lại. Trả danh sách loại cây (isPreview = true)',
    schema: successSchema(CutListPlanListEnvelopeDto, { success: true, data: SAMPLE_LIST }),
  })
  @ApiResponse({
    status: 400,
    description: '...',
    schema: errorSchema(400, 'Chỉ reset sơ đồ khi dự án đang ở trạng thái QUOTED', `${BASE_PATH}/reset-settings`),
  })
  @ApiForbiddenResponse({
    description: '...',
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

  @Patch(':ruleId/settings')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Chỉnh thông số / chiến lược tối ưu của 1 loại cây, hệ thống chạy lại thuật toán',
    description: `...`,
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
    description: '...',
    schema: errorSchema(
      400,
      'Chỉ chỉnh lưỡi cưa / số dư khi dự án đang ở trạng thái QUOTED',
      `${BASE_PATH}/${SAMPLE_RULE_ID}/settings`,
    ),
  })
  @ApiForbiddenResponse({
    description: '...',
    schema: errorSchema(403, FORBIDDEN_MESSAGE, `${BASE_PATH}/${SAMPLE_RULE_ID}/settings`),
  })
  @ApiResponse({
    status: 404,
    description: '...',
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
