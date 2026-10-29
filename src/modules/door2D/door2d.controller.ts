/*
https://docs.nestjs.com/controllers#controllers
*/

import { Controller, Get, Param, ParseUUIDPipe, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard'
import { RolesGuard } from 'src/common/guards/roles.guard'
import { Door2dService } from './door2d.service'
import { Door2DResponseDto } from './dto/door2d.response.dto'

const ALUMINUM_NOTE = `
### Bóc tách nhôm (\`aluminum\`)
Mỗi bộ cửa có thêm trường \`aluminum\` cho biết cần bao nhiêu thanh nhôm:
- \`totalPieces\`: tổng số thanh của bộ cửa.
- \`profiles[]\`: tổng hợp theo loại cây (\`profileCode\`, \`profileName\`, \`totalPieces\`).
- \`items[]\`: từng thanh (\`pieceLabel\`, \`partName\`, \`componentPosition\`, \`cutLengthMm\`, góc cắt, \`quantity\`, trạng thái cắt / QC / ráp).

| Trạng thái dự án | \`aluminum\` | \`isPreview\` |
|---|---|---|
| \`SURVEYING\` | \`null\` | - |
| \`QUOTED\` | Tính tại chỗ, chưa lưu DB. Trạng thái cắt / QC / ráp là \`null\` | \`true\` |
| Từ \`PRODUCTION_CONFIRMED\` | Đọc dữ liệu đã lưu, kèm \`isCut\`, \`qcStatus\`, \`isAssembled\` | \`false\` |

\`aluminum = null\` cũng xảy ra khi bộ cửa chưa đo đủ hoặc danh mục cây nhôm chưa khai báo đủ.
`

@ApiTags('Door-2D')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('door-2d')
export class Door2dController {
  constructor(private readonly door2dService: Door2dService) {}

  @Get('doors/:doorId')
  @ApiOperation({
    summary: 'Dữ liệu dựng mô hình 2D + bóc tách nhôm của 1 bộ cửa',
    description: `Trả số đo phủ bì, cánh, kính và danh sách thanh nhôm của 1 bộ cửa.\n${ALUMINUM_NOTE}`,
  })
  @ApiOkResponse({ type: Door2DResponseDto })
  @ApiNotFoundResponse({ description: 'Không tìm thấy bộ cửa' })
  getDoor(@Param('doorId', ParseUUIDPipe) doorId: string) {
    return this.door2dService.getDoor(doorId)
  }

  @Get('projects/:projectId/doors')
  @ApiOperation({
    summary: 'Dữ liệu dựng mô hình 2D + bóc tách nhôm của toàn bộ cửa trong công trình',
    description: `Trả danh sách bộ cửa của công trình. Nên dùng API này để load cả danh sách rồi chọn cửa trên UI (nhanh hơn gọi từng cửa).\n${ALUMINUM_NOTE}`,
  })
  @ApiOkResponse({ type: [Door2DResponseDto] })
  @ApiNotFoundResponse({ description: 'Không tìm thấy công trình' })
  getProjectDoors(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.door2dService.getProjectDoors(projectId)
  }
}
