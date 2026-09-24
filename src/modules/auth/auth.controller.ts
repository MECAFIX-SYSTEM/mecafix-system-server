import { Controller, Post, Get, Body, UseGuards, HttpCode, HttpStatus, Query, Patch, Param } from '@nestjs/common'
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger'
import { AuthService } from './auth.service'
import { LoginDto } from './dto/login.dto'
import { CreateUserDto } from './dto/create-user.dto'
import { LoginResponseDto, UserProfileDto } from './dto/auth-response.dto'
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard'
import { RolesGuard } from '../../common/guards/roles.guard'
import { Roles } from '../../common/decorators/roles.decorator'
import { CurrentUser } from '../../common/decorators/current-user.decorator'
import { User, UserRole } from '@prisma/client'
import {
  ChangePasswordDto,
  QueryUsersDto,
  ResetPasswordByOwnerDto,
  UpdateUserStatusDto,
} from './dto/user-management.dto'

@ApiTags('1. Xác thực & Phân quyền (Auth & RBAC)')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Đăng nhập hệ thống nội bộ MECAFIX',
    description:
      'Dành cho tất cả các nhân sự (Chủ xưởng, Thợ đo, Thợ xưởng, QC, Thợ thi công). Nhận về Bearer JWT token mang UserRole để thực thi phân quyền.',
  })
  @ApiResponse({
    status: 200,
    description: 'Đăng nhập thành công, trả về Access Token và Profile người dùng',
    type: LoginResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Sai số điện thoại hoặc mật khẩu' })
  async login(@Body() dto: LoginDto): Promise<LoginResponseDto> {
    return this.authService.login(dto)
  }

  @Post('users')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SHOP_OWNER)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Khởi tạo tài khoản nhân sự mới',
    description:
      'Chỉ Shop Owner mới có quyền gọi API này để tạo tài khoản cho Thợ đo (SURVEYOR), Thợ xưởng (WORKSHOP_FABRICATOR), QC (QC_INSPECTOR), hoặc Thợ lắp đặt (ON_SITE_INSTALLER).',
  })
  @ApiResponse({
    status: 201,
    description: 'Khởi tạo tài khoản nhân sự thành công',
    type: UserProfileDto,
  })
  @ApiResponse({ status: 403, description: 'Tài khoản không đủ quyền (Chỉ dành cho Shop Owner)' })
  @ApiResponse({ status: 409, description: 'Số điện thoại đã tồn tại trong hệ thống' })
  async createUser(@Body() dto: CreateUserDto): Promise<UserProfileDto> {
    return this.authService.createUser(dto)
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Lấy thông tin tài khoản hiện tại',
    description: 'Dành cho app/web client lấy thông tin định danh và vai trò role từ Token.',
  })
  @ApiResponse({
    status: 200,
    description: 'Lấy thông tin thành công',
    type: UserProfileDto,
  })
  @ApiResponse({ status: 401, description: 'Token không hợp lệ hoặc hết hạn' })
  async getMe(@CurrentUser() user: User): Promise<UserProfileDto> {
    return this.authService.getProfile(user.id)
  }

  @Post('change-password')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Đổi mật khẩu cá nhân',
    description: 'Dành cho bất kỳ nhân sự nào muốn tự đổi mật khẩu đang dùng.',
  })
  @ApiResponse({ status: 200, description: 'Đổi mật khẩu thành công' })
  @ApiResponse({ status: 400, description: 'Mật khẩu cũ không chính xác' })
  async changePassword(@CurrentUser() user: User, @Body() dto: ChangePasswordDto) {
    return this.authService.changePassword(user.id, dto)
  }

  @Get('users')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SHOP_OWNER)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Lấy danh sách nhân sự xưởng',
    description:
      'Chỉ Shop Owner có quyền gọi. Dùng để xem danh sách nhân sự hoặc lọc theo Role (VD: lấy danh sách thợ xưởng để giao task Kanban, lấy thợ đo để giao đi công trình).',
  })
  @ApiResponse({
    status: 200,
    description: 'Lấy danh sách nhân sự thành công',
    type: [UserProfileDto],
  })
  async getUsers(@Query() query: QueryUsersDto): Promise<UserProfileDto[]> {
    return this.authService.getUsers(query)
  }

  @Patch('users/:id/status')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SHOP_OWNER)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Khóa hoặc mở khóa tài khoản thợ',
    description:
      'Dùng khi thợ nghỉ việc hoặc bị đình chỉ công việc. Tài khoản bị khóa (isActive=false) sẽ không thể đăng nhập.',
  })
  @ApiResponse({ status: 200, description: 'Cập nhật trạng thái thành công', type: UserProfileDto })
  async updateUserStatus(@Param('id') id: string, @Body() dto: UpdateUserStatusDto): Promise<UserProfileDto> {
    return this.authService.updateUserStatus(id, dto.isActive)
  }

  @Patch('users/:id/reset-password')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SHOP_OWNER)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: '[CHỦ XƯỞNG] Đặt lại mật khẩu cho thợ',
    description: 'Chủ xưởng can thiệp cấp lại mật khẩu trực tiếp khi thợ quên.',
  })
  @ApiResponse({ status: 200, description: 'Đặt lại mật khẩu thành công' })
  async resetPassword(@Param('id') id: string, @Body() dto: ResetPasswordByOwnerDto) {
    return this.authService.resetPasswordByOwner(id, dto)
  }
}
