/*
https://docs.nestjs.com/controllers#controllers
*/

import { Controller, Get, Param, ParseUUIDPipe, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard'
import { RolesGuard } from 'src/common/guards/roles.guard'
import { Door2dService } from './door2d.service'
import { Door2DResponseDto } from './dto/door2d.response.dto'

@ApiTags('Door-2D')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('door-2d')
export class Door2dController {
  constructor(private readonly door2dService: Door2dService) {}

  @Get('doors/:doorId')
  @ApiOperation({ summary: 'Dữ liệu dựng mô hình 2D của 1 bộ cửa' })
  @ApiOkResponse({ type: Door2DResponseDto })
  @ApiNotFoundResponse({ description: 'Không tìm thấy bộ cửa' })
  getDoor(@Param('doorId', ParseUUIDPipe) doorId: string) {
    return this.door2dService.getDoor(doorId)
  }

  @Get('projects/:projectId/doors')
  @ApiOperation({ summary: 'Dữ liệu dựng mô hình 2D của toàn bộ cửa trong công trình' })
  @ApiOkResponse({ type: [Door2DResponseDto] })
  @ApiNotFoundResponse({ description: 'Không tìm thấy công trình' })
  getProjectDoors(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.door2dService.getProjectDoors(projectId)
  }
}
