import { Controller, Get, Post, Patch, Delete, Body, Param, UseGuards } from '@nestjs/common'
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiBody, ApiParam } from '@nestjs/swagger'
import { DoorsService } from './doors.service'
import { CreateDoorDto } from './dto/create-door.dto'
import { UpdateDoorDto } from './dto/update-door.dto'
import { VerifyGlassDto } from './dto/verify-glass.dto'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { Roles } from '../../common/decorators/roles.decorator'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { User, UserRole, DoorType, OpeningDirection } from '@prisma/client'
import { PresetDoorsDto } from './dto/preset-doors.dto'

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
- Công thức kính, loại kính và đơn giá được lấy từ cấu hình công trình.

### Cách thao tác trên Swagger
1. Bấm **Authorize**, đăng nhập bằng tài khoản có role \`SURVEYOR\` hoặc \`SHOP_OWNER\`, rồi nhập JWT.
2. Chỉ gửi \`projectId\`, \`code\`, \`doorType\`, \`openingDirection\` và W/H phủ bì (mm). \`quantity\` mặc định là 1.
3. Xem \`costEstimation\` trong response để biết diện tích và thành tiền.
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
    return this.doorsService.create(dto, user.id)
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
    summary: 'Xem chi tiết 1 bộ cửa, giá tiền & bảng phôi nhôm cần cắt',
  })
  @ApiResponse({ status: 200, description: 'Lấy thông tin thành công' })
  async findOne(@Param('id') id: string) {
    return this.doorsService.findOne(id)
  }

  @Patch(':doorId')
  @Roles(UserRole.SURVEYOR, UserRole.SHOP_OWNER)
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
- Vách fix trừ kính 72mm mỗi chiều. Hệ khác dùng công thức đã lưu trong cấu hình chủ xưởng.
- Server áp công thức theo \`components[].doorType\` cho từng phần, kể cả cửa chỉ có một component. Ví dụ component \`FIXED_WINDOW\` dùng công thức fix; component \`CASEMENT_DOOR\` dùng công thức cửa đi.
- Diện tích tính riêng từng component = W×H/1.000.000 m²; cộng diện tích tất cả component của bộ cửa, nhân số lượng và đơn giá công trình (mặc định 2.500.000 đ/m²) để ra thành tiền.

Response trả cửa đã lưu, số đo/phủ bì và kính lý thuyết từng component trong \`componentMeasurements\`, \`costEstimation\` gồm diện tích m², đơn giá, thành tiền, và \`projectStatus\`. Khi tất cả bộ cửa của project đã đo đủ, \`projectStatus\` trả \`QUOTED\`; nếu còn cửa/khoang thiếu, trả \`SURVEYING\`. Nếu cập nhật số đo, trạng thái xác nhận kính sẽ được đặt lại.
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
  async update(@Param('doorId') doorId: string, @Body() dto: UpdateDoorDto, @CurrentUser() user: User) {
    return this.doorsService.update(doorId, dto, user.id, user.role)
  }

  @Patch(':id/verify-glass')
  @Roles(UserRole.WORKSHOP_FABRICATOR, UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[THỢ XƯỞNG / CHỦ XƯỞNG] Chốt chặn lọt lòng kính thực tế',
    description: `
### Khi nào dùng?
Sau khi thợ xưởng đo kính thực tế, dùng API này để so sánh với kích thước kính lý thuyết và xác nhận kính.

### Cách gửi
- Cửa một khoang: gửi \`glassActualW\` và \`glassActualH\` (mm).
- Cửa chia đố: gửi \`componentGlassMeasurements\` cho **đủ từng position** đã lưu trong số đo cửa; mỗi phần gồm \`position\`, \`glassActualW\`, \`glassActualH\`.
- Chênh lệch trên 5mm sẽ được trả về trong \`warning\`; vẫn ghi nhận xác nhận nhưng cần kiểm tra cảnh báo.

Trên Swagger: **Authorize** bằng tài khoản \`WORKSHOP_FABRICATOR\` hoặc \`SHOP_OWNER\` → nhập \`doorId\` → chọn ví dụ → **Execute**.
    `,
  })
  @ApiBody({
    type: VerifyGlassDto,
    examples: {
      'Cửa một khoang': {
        value: { glassActualW: 675, glassActualH: 2010 },
      },
      'Cửa chia hai khoang': {
        value: {
          componentGlassMeasurements: [
            { position: 'TOP', glassActualW: 728, glassActualH: 428 },
            { position: 'BOTTOM', glassActualW: 1128, glassActualH: 1728 },
          ],
        },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Xác nhận kích thước kính thành công' })
  async verifyGlass(@Param('id') id: string, @Body() dto: VerifyGlassDto, @CurrentUser() user: User) {
    return this.doorsService.verifyGlass(id, dto, user.id)
  }

  @Delete(':id')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Xóa bộ cửa (Tự động trừ tiền công trình)',
  })
  @ApiResponse({ status: 200, description: 'Xóa thành công' })
  async remove(@Param('id') id: string, @CurrentUser() user: User) {
    return this.doorsService.remove(id, user.id)
  }

  @Post('preset-doors/:projectId')
  @Roles(UserRole.SHOP_OWNER)
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Khai báo tổng số lượng bộ cửa & gán biến thể cho từng bộ',
    description: `
### QUY TẮC RÀNG BUỘC:
- Trường \`totalDoors\` đại diện cho tổng số lượng bộ cửa của công trình.
- Mảng \`doors\` phải chứa **chính xác số lượng object bằng với \`totalDoors\`**.
- Mỗi object là 1 bộ cửa riêng biệt (không có trường \`quantity\`), bắt buộc phải có mã riêng (\`code\`) và biến thể quy tắc (\`variantKey\`).
- Cửa không chia đố loại \`CASEMENT_DOOR\`/\`CASEMENT_WINDOW\`: bắt buộc truyền \`numPanels: 1\` hoặc \`2\`.
- Cửa chia đố: truyền \`componentPanels\` gồm số cánh riêng cho mỗi component mở (ví dụ TOP/BOTTOM); component \`FIXED_WINDOW\` không khai báo số cánh.
- Nếu tất cả component là \`FIXED_WINDOW\`, không truyền \`numPanels\` hoặc \`componentPanels\`.
- Ví dụ \`DOOR_TRANSOM_FIX_2P\`: TOP là \`FIXED_WINDOW\`, BOTTOM là \`CASEMENT_DOOR\`; chỉ gửi \`componentPanels: [{ "position": "BOTTOM", "numPanels": 2 }]\`. Khi nhập số đo vẫn gửi phủ bì cho cả TOP và BOTTOM.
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
              variantKey: 'DOOR_TRANSOM_FIX_2P',
              componentPanels: [{ position: 'BOTTOM', numPanels: 2 }],
              wallNotes: 'TOP là FIX (không có cánh); BOTTOM là cửa đi 2 cánh',
            },
            {
              code: 'D2',
              doorType: DoorType.CASEMENT_DOOR,
              variantKey: 'DOOR_1P', // Key mới
              numPanels: 1,
              wallNotes: 'Cửa thông phòng ngủ 1',
            },
            {
              code: 'W1',
              doorType: DoorType.CASEMENT_WINDOW,
              variantKey: 'WIN_2P_SWING', // Key mới
              numPanels: 2,
              wallNotes: 'Cửa sổ ban công trước',
            },
          ],
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Khởi tạo danh sách bộ cửa thành công' })
  async presetDoors(@Param('projectId') projectId: string, @Body() dto: PresetDoorsDto, @CurrentUser() user: User) {
    return this.doorsService.presetDoors(projectId, dto, user.id)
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
4. Trong \`doorsToMeasure\`, mỗi cửa có \`doorId\`, mã cửa, \`isMeasured\`, \`currentDimensions\` và hướng dẫn \`measurementGuidance\`.
5. Nếu \`requiresMullionDimension=false\`, dùng W/H phủ bì chung. Nếu \`true\`, dùng từng \`components[].position\` làm position cho cặp W/H trong \`PATCH /api/v1/doors/{doorId}\`. Với \`GRID\`, gửi một phần tử cho mỗi ô, đặt position như \`GRID_1\`, \`GRID_2\`.

\`projectInfo.status\` là trạng thái hiện hành. Thợ chỉ được nhập số đo khi dự án ở \`SURVEYING\` hoặc \`QUOTED\`; khi đã chốt sản xuất thì API cập nhật số đo bị khóa.
\`summary.measuredDoors\` chỉ tính cửa đã nhập đủ khoang; \`unmeasuredDoors\` là số cửa còn thiếu số đo. Sau khi cửa cuối cùng được đo đủ, hệ thống tự chuyển dự án sang \`QUOTED\`, cộng diện tích và tính tổng tiền.
    `,
  })
  @ApiResponse({ status: 200, description: 'Lấy danh mục nhiệm vụ đo thành công' })
  async getSurveyTaskDetail(@Param('projectId') projectId: string, @CurrentUser() user: User) {
    return this.doorsService.getSurveyTaskDetail(projectId, user.id, user.role)
  }
}
