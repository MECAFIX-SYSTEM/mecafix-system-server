import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  UseGuards,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { memoryStorage } from 'multer'
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiBody, ApiParam, ApiConsumes } from '@nestjs/swagger'
import { DoorsService } from './doors.service'
import { CreateDoorDto } from './dto/create-door.dto'
import { UpdateDoorDto } from './dto/update-door.dto'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { Roles } from '../../common/decorators/roles.decorator'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { User, UserRole, DoorType, OpeningDirection } from '@prisma/client'
import { PresetDoorsDto } from './dto/preset-doors.dto'
import { UpdateDoorPricingConfigDto } from './dto/update-door-pricing-config.dto'
import type { QcEvidenceFile } from '../qc/qc-evidence-storage.service'

@ApiTags('1. Luồng 1: Khảo Sát, Bóc Tách Kỹ Thuật & Sinh Báo Giá')
@Controller('doors')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth('JWT-auth')
export class DoorsController {
  constructor(private readonly doorsService: DoorsService) {}

  @Post()
  @Roles(UserRole.SURVEYOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[THỢ ĐO / CHỦ XƯỞNG] Tạo cửa mới chưa có trong danh mục -> Bóc tách và tính giá',
    description: `
### Khi nào dùng API này?
- Dùng để **tạo cửa mới** khi cửa đó chưa nằm trong danh mục đã khai báo bằng \`POST /api/v1/doors/preset-doors/{projectId}\`.
- Nếu chủ xưởng đã khai báo cửa và thợ đo đang điền số đo, hãy dùng \`PATCH /api/v1/doors/{doorId}\` bên dưới; không POST thêm cửa trùng.
- Bắt buộc truyền \`system\` để chọn hệ nhôm riêng cho cửa; \`glassType\` có thể bỏ trống để dùng loại kính mặc định của hệ nhôm.
- Giá khung, giá kính và công thức được snapshot từ danh mục tại thời điểm tạo cửa; response trả riêng tiền khung và tiền kính.

### Cách thao tác trên Swagger
1. Bấm **Authorize**, đăng nhập bằng tài khoản có role \`SURVEYOR\` hoặc \`SHOP_OWNER\`, rồi nhập JWT.
2. Gửi \`projectId\`, \`code\`, \`doorType\`, \`system\`, \`openingDirection\` và W/H phủ bì (mm); \`glassType\` và màu có thể bỏ trống để dùng mặc định. \`quantity\` mặc định là 1.
3. Xem \`costEstimation.frameTotal\`, \`costEstimation.glassTotal\` và \`costEstimation.total\` trong response.
    `,
  })
  @ApiBody({
    type: CreateDoorDto,
    examples: {
      '1. Cửa đi mở Trái (D1)': {
        value: {
          projectId: 'id-cua-project',
          code: 'D1',
          doorType: DoorType.CASEMENT_DOOR,
          system: 'XINGFA_65',
          openingDirection: OpeningDirection.LEFT,
          numPanels: 1,
          rawWidth: 900,
          rawHeight: 2200,
          quantity: 1,
          wallNotes: 'Cửa mở trái ra ban công, nền hoàn thiện +0.00',
        },
      },
      '2. Cửa sổ mở Hất (W1)': {
        value: {
          projectId: 'id-cua-project',
          code: 'W1',
          doorType: DoorType.CASEMENT_WINDOW,
          system: 'XINGFA_65',
          openingDirection: OpeningDirection.UP,
          numPanels: 1,
          rawWidth: 600,
          rawHeight: 1200,
          quantity: 1,
          wallNotes: 'Cửa sổ mở hất wc',
        },
      },
      '3. Vách kính chết Fix (FIX1)': {
        value: {
          projectId: 'id-cua-project',
          code: 'FIX1',
          doorType: DoorType.FIXED_WINDOW,
          system: 'XINGFA_65',
          openingDirection: OpeningDirection.FIXED,
          numPanels: 0,
          rawWidth: 1500,
          rawHeight: 2400,
          quantity: 1,
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Bóc tách cửa và tính tiền thành công' })
  async create(@Body() dto: CreateDoorDto, @CurrentUser() user: User) {
    return this.doorsService.create(dto, user.id, user.role)
  }

  @Get('by-project/:projectId')
  @ApiOperation({
    summary: 'Lấy toàn bộ danh sách cửa của một công trình',
    description:
      'Trả danh sách gọn: mã cửa, loại cửa, phủ bì ngang/cao (mm), kích thước kính theo từng khoang (mm) và tổng tiền từng bộ cửa. Không trả bảng phôi, cấu hình phần cứng hay metadata nội bộ.',
  })
  @ApiResponse({
    status: 200,
    description: 'Danh sách cửa dạng rút gọn gồm mã, loại, số đo phủ bì, kích thước kính và totalDoorPrice.',
  })
  async findByProject(@Param('projectId') projectId: string) {
    return this.doorsService.findByProject(projectId)
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Xem chi tiết 1 bộ cửa, số đo và giá tiền',
  })
  @ApiResponse({ status: 200, description: 'Lấy thông tin thành công' })
  async findOne(@Param('id') id: string) {
    return this.doorsService.findOne(id)
  }

  @Patch(':doorId/pricing-config')
  @Roles(UserRole.SHOP_OWNER, UserRole.SURVEYOR)
  @ApiParam({ name: 'doorId', description: 'ID của bộ cửa cần cập nhật màu, biến thể, hệ nhôm hoặc loại kính.' })
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / THỢ ĐO] Cập nhật màu, biến thể, hệ nhôm hoặc loại kính cho một bộ cửa',
    description:
      'Cập nhật màu nhôm riêng, biến thể/hệ nhôm/loại kính, snapshot giá và tổng báo giá project. Màu không ảnh hưởng giá; gửi chuỗi rỗng để dùng màu mặc định của project. Khi đổi biến thể, số đo cũ bị xóa, project chuyển về SURVEYING để thợ đo nhập lại và QC duyệt trước khi báo giá lại.',
  })
  @ApiBody({ type: UpdateDoorPricingConfigDto })
  @ApiResponse({ status: 200, description: 'Cấu hình cửa và tổng báo giá đã được cập nhật.' })
  async updatePricingConfig(
    @Param('doorId') doorId: string,
    @Body() dto: UpdateDoorPricingConfigDto,
    @CurrentUser() user: User,
  ) {
    return this.doorsService.updatePricingConfig(doorId, dto, user.id, user.role)
  }

  @Patch(':doorId')
  @Roles(UserRole.SURVEYOR, UserRole.SHOP_OWNER)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiParam({
    name: 'doorId',
    description:
      'ID của bộ cửa cần nhập số đo. Lấy từ doorsToMeasure[].doorId trong GET /api/v1/doors/survey-task/{projectId} hoặc từ response preset danh sách cửa.',
    example: 'd6ff18a2-50d5-4176-82d2-64122744ca6f',
  })
  @ApiOperation({
    summary: '[THỢ ĐO / CHỦ XƯỞNG] Nhập hoặc cập nhật số đo cho cửa đã được khai báo',
    description: `
### Quy trình nhập số đo trên Swagger
1. Bấm **Authorize** và dùng tài khoản thợ đo được giao công trình (role \`SURVEYOR\`) hoặc \`SHOP_OWNER\`.
2. Gọi \`GET /api/v1/doors/survey-task/{projectId}\`. Chọn đúng cửa trong \`doorsToMeasure\`, lấy \`doorId\` (hoặc lấy \`id\` trong response preset) rồi điền vào path \`/api/v1/doors/{doorId}\`. Đây là ID của bản ghi Door, không phải \`projectId\`, mã cửa (\`code\`) hay ID của variant.
3. Đọc \`measurementGuidance.requiresMullionDimension\` và \`measurementGuidance.components\`:
   - Luôn xem từng component có \`position\` và \`doorType\` gì. Server chọn công thức theo \`doorType\` của component.
   - Một component (cửa không chia đố): nhập đúng một cặp \`rawWidth\`/\`rawHeight\` trong \`componentMeasurements\`, dùng đúng \`position\` của component.
   - Nhiều component (cửa chia đố): nhập một cặp W/H phủ bì riêng cho **từng** component, đúng \`position\`; ví dụ TOP và BOTTOM cần 4 số đo.
   - Component \`GRID\` đại diện cho nhiều ô: nhập mỗi ô thành một phần tử riêng, với position duy nhất như \`GRID_1\`, \`GRID_2\`, ... và W/H của chính ô đó.
4. Bấm **Try it out** → điền \`doorId\` vào path → nhập số đo trong request body → **Execute**. Không cần lặp lại ID trong body; path xác định duy nhất bộ cửa được cập nhật.

### Cách tính
- Xingfa 65: cửa đi 1 cánh trừ khung bao W/H lần lượt 80/45mm, cửa đi 2 cánh trừ 86/50mm (chiều ngang cánh = W-86, không chia đôi theo công thức đã chốt); phần cánh trừ kính 145mm.
- Cửa sổ 1 cánh trừ khung bao 48/48mm, cửa sổ 2 cánh trừ 54/48mm; phần cánh trừ kính 130mm.
- Vách fix trừ kính 72mm mỗi chiều. Hệ khác dùng công thức đã xác nhận trong danh mục hệ nhôm.
- Server áp công thức theo \`components[].doorType\` cho từng phần, kể cả cửa chỉ có một component. Ví dụ component \`FIXED_WINDOW\` dùng công thức fix; component \`CASEMENT_DOOR\` dùng công thức cửa đi.
- Tiền khung = diện tích phủ bì × giá khung/m²; tiền kính = diện tích kính lý thuyết × giá kính/m². Cộng diện tích các component rồi nhân số lượng; đơn giá riêng của cửa được snapshot từ danh mục giá.

Mỗi request gửi số đo hoàn chỉnh cho đúng một bộ cửa. Sau khi lưu thành công, cửa chuyển sang \`surveyQcStatus=PENDING\` để QC kiểm tra; không thể sửa cửa đang chờ QC hoặc đã được duyệt. Nếu QC từ chối, SURVEYOR sửa và gửi lại chính cửa đó bằng endpoint này. Project chỉ chuyển \`QUOTED\` khi QC đã duyệt tất cả bộ cửa. Response trả số đo/phủ bì, kính lý thuyết từng component và \`costEstimation\` gồm tiền khung, tiền kính, tổng thành tiền cùng \`projectStatus\`.
    `,
  })
  @ApiBody({
    type: UpdateDoorDto,
    examples: {
      'Cửa một component (đọc position trong hướng dẫn đo)': {
        value: {
          componentMeasurements: [{ position: 'SINGLE', rawWidth: 900, rawHeight: 2200 }],
          wallNotes: 'Một component CASEMENT_DOOR',
        },
      },
      'Cửa một khoang - tương thích request cũ': {
        value: { rawWidth: 900, rawHeight: 2200, wallNotes: 'Đã đo tại công trình' },
      },
      'Cửa chia hai khoang': {
        value: {
          componentMeasurements: [
            { position: 'TOP', rawWidth: 900, rawHeight: 500 },
            { position: 'BOTTOM', rawWidth: 900, rawHeight: 2200 },
          ],
          wallNotes: 'TOP là FIXED_WINDOW; BOTTOM là CASEMENT_DOOR, mỗi khoang dùng công thức riêng',
        },
      },
      'Vách GRID gồm nhiều ô': {
        value: {
          componentMeasurements: [
            { position: 'GRID_1', rawWidth: 600, rawHeight: 800 },
            { position: 'GRID_2', rawWidth: 700, rawHeight: 900 },
          ],
          wallNotes: 'Đo từng ô kính trong lưới',
        },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Cập nhật thành công' })
  async update(
    @Param('doorId') doorId: string,
    @Body() dto: UpdateDoorDto,
    @CurrentUser() user: User,
    @UploadedFile() file?: QcEvidenceFile,
  ) {
    return this.doorsService.update(doorId, dto, user.id, user.role, file)
  }

  @Delete(':doorId')
  @Roles(UserRole.SHOP_OWNER, UserRole.SURVEYOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / THỢ ĐO] Xóa bộ cửa khỏi project trước khi chốt sản xuất',
    description:
      'Xóa bộ cửa khi project đang SURVEYING hoặc QUOTED và tính lại diện tích/tổng báo giá. SURVEYOR phải là người được giao project và đã bắt đầu task khảo sát.',
  })
  @ApiResponse({ status: 200, description: 'Đã xóa bộ cửa và tính lại báo giá project.' })
  async remove(@Param('doorId') doorId: string, @CurrentUser() user: User) {
    return this.doorsService.remove(doorId, user.id, user.role)
  }

  @Post('preset-doors/:projectId')
  @Roles(UserRole.SHOP_OWNER, UserRole.SURVEYOR)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG / THỢ ĐO] Khai báo hoặc thêm danh sách cửa và chọn biến thể theo từng bộ',
    description: `
### QUY TẮC RÀNG BUỘC:
- Chủ xưởng khai báo danh sách ban đầu khi project đang \`SURVEYING\`; khi project đã \`QUOTED\`, chủ xưởng gọi \`POST /api/v1/projects/{id}/request-additional-door-survey\` trước để giao task khảo sát mới và chuyển project về \`SURVEYING\`.
- SURVEYOR được giao phải bắt đầu task khảo sát trước khi khai báo/thêm cửa. API chỉ thêm các mã cửa mới, không ghi đè hoặc xóa danh sách cửa/số đo hiện có.
- Sau khi khai báo, thợ đo nhập số đo từng cửa bằng \`PATCH /api/v1/doors/{doorId}\`; QC duyệt số đo, hệ thống tính lại tổng diện tích và báo giá.
- Trường \`totalDoors\` là số cửa trong request lần này, phải bằng số phần tử của mảng \`doors\`.
- Mảng \`doors\` phải chứa **chính xác số lượng object bằng với \`totalDoors\`**.
- Mỗi object là 1 bộ cửa riêng biệt (không có trường \`quantity\`), bắt buộc phải có mã riêng (\`code\`) và biến thể quy tắc (\`variantKey\`).
- Bắt buộc chọn \`system\` riêng cho từng bộ cửa; không lấy hệ nhôm từ project. \`glassType\` có thể truyền riêng hoặc để lấy kính mặc định của hệ nhôm. Giá và công thức được snapshot từ danh mục lúc tạo cửa.
- Lấy các lựa chọn và giá hiện hành qua \`GET /api/v1/pricing-catalog/aluminum-systems\` và \`GET /api/v1/pricing-catalog/glass-types\`.
- Chỉ các hệ nhôm đang bật trong danh mục (\`isActive: true\`) mới được phép dùng để tạo cửa.
- Cửa không chia đố loại \`CASEMENT_DOOR\`/\`CASEMENT_WINDOW\`: bắt buộc truyền \`numPanels: 1\` hoặc \`2\`.
- Cửa chia đố: truyền \`componentPanels\` gồm số cánh riêng cho mỗi component mở (ví dụ TOP/BOTTOM); component \`FIXED_WINDOW\` không khai báo số cánh.
- Nếu tất cả component là \`FIXED_WINDOW\`, không truyền \`numPanels\` hoặc \`componentPanels\`.
- Ví dụ \`DOOR_2P_IN_TRANSOM_FIX\`: TOP là \`FIXED_WINDOW\`, BOTTOM là \`CASEMENT_DOOR\`; chỉ gửi \`componentPanels: [{ "position": "BOTTOM", "numPanels": 2 }]\`. Khi nhập số đo vẫn gửi phủ bì cho cả TOP và BOTTOM.
    `,
  })
  @ApiBody({
    type: PresetDoorsDto,
    examples: {
      'Ví dụ: totalDoors = 3 tương ứng đúng 3 object bộ cửa': {
        value: {
          totalDoors: 3,
          doors: [
            {
              code: 'D1',
              doorType: DoorType.CASEMENT_DOOR,
              system: 'XINGFA_65',
              glassType: 'TEMPERED_8MM',
              variantKey: 'DOOR_2P_IN_TRANSOM_FIX',
              componentPanels: [{ position: 'BOTTOM', numPanels: 2 }],
              wallNotes: 'TOP là FIX (không có cánh); BOTTOM là cửa đi 2 cánh mở vào trong',
            },
            {
              code: 'D2',
              doorType: DoorType.CASEMENT_DOOR,
              system: 'XINGFA_65',
              glassType: 'LAMINATED_8_38MM',
              variantKey: 'DOOR_1P_IN-LEFT',
              numPanels: 1,
              wallNotes: 'Cửa thông phòng ngủ 1, mở vào trong bên trái',
            },
            {
              code: 'W1',
              doorType: DoorType.CASEMENT_WINDOW,
              system: 'XINGFA_65',
              variantKey: 'WIN_2P_IN',
              numPanels: 2,
              wallNotes: 'Cửa sổ ban công trước, 2 cánh mở vào trong',
            },
          ],
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Khởi tạo danh sách bộ cửa thành công' })
  async presetDoors(@Param('projectId') projectId: string, @Body() dto: PresetDoorsDto, @CurrentUser() user: User) {
    return this.doorsService.presetDoors(projectId, dto, user.id, user.role)
  }

  @Get('survey-task/:projectId')
  @Roles(UserRole.SURVEYOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[THỢ ĐO] Xem danh sách các bộ cửa cần đo và quy tắc biến thể chi tiết',
    description: `
### Bước đầu tiên của thợ đo
1. Bấm **Authorize** bằng JWT của tài khoản role \`SURVEYOR\`.
2. Nhập \`projectId\` vào path rồi bấm **Execute**.
3. Chỉ surveyor được gán trực tiếp vào công trình mới xem được; surveyor khác nhận \`403 Forbidden\`.
4. Khi cần thêm cửa, chủ xưởng giao khảo sát bổ sung trước nếu project đã \`QUOTED\`; sau đó chọn biến thể qua \`GET /api/v1/door-variants\`, chọn hệ nhôm/kính qua pricing catalog, rồi gửi các cửa mới bằng \`POST /api/v1/doors/preset-doors/{projectId}\`.
5. Tùy chọn cập nhật màu mặc định/ngày giờ bàn giao bằng \`PATCH /api/v1/projects/{projectId}/survey-details\`.
6. Trong \`doorsToMeasure\`, mỗi cửa có \`doorId\`, mã cửa, hệ nhôm, màu, \`isMeasured\`, \`currentDimensions\` và hướng dẫn \`measurementGuidance\`.
7. Nếu \`requiresMullionDimension=false\`, dùng W/H phủ bì chung. Nếu \`true\`, dùng từng \`components[].position\` làm position cho cặp W/H trong \`PATCH /api/v1/doors/{doorId}\`. Với \`GRID\`, gửi một phần tử cho mỗi ô, đặt position như \`GRID_1\`, \`GRID_2\`.

\`projectInfo.status\` là trạng thái hiện hành. Thợ chỉ được nhập số đo khi dự án ở \`SURVEYING\` hoặc \`QUOTED\`; khi đã chốt sản xuất thì API cập nhật số đo bị khóa.
\`summary.measuredDoors\` chỉ tính cửa đã nhập đủ khoang; \`unmeasuredDoors\` là số cửa còn thiếu số đo. Sau khi cửa cuối cùng được đo đủ, hệ thống tự chuyển dự án sang \`QUOTED\`, cộng diện tích và tính tổng tiền.
    `,
  })
  @ApiResponse({ status: 200, description: 'Lấy danh mục nhiệm vụ đo thành công' })
  async getSurveyTaskDetail(@Param('projectId') projectId: string, @CurrentUser() user: User) {
    return this.doorsService.getSurveyTaskDetail(projectId, user.id, user.role)
  }
}
