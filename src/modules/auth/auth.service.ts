/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import {
  Injectable,
  UnauthorizedException,
  ConflictException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import * as bcrypt from 'bcrypt'
import { PrismaService } from '../../database/prisma.service'
import { LoginDto } from './dto/login.dto'
import { CreateUserDto } from './dto/create-user.dto'
import { LoginResponseDto, UserProfileDto } from './dto/auth-response.dto'
import { JwtPayload } from './jwt.strategy'
import { ChangePasswordDto, QueryUsersDto, ResetPasswordByOwnerDto } from './dto/user-management.dto'

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {}

  /**
   * Đăng nhập nội bộ xưởng bằng SĐT + Mật khẩu
   */
  async login(dto: LoginDto): Promise<LoginResponseDto> {
    const user = await this.prisma.user.findUnique({
      where: { phone: dto.phone },
    })

    if (!user) {
      throw new UnauthorizedException('Số điện thoại hoặc mật khẩu không chính xác')
    }

    if (!user.isActive) {
      throw new UnauthorizedException('Tài khoản đã bị tạm ngưng hoạt động')
    }

    const isMatch = await bcrypt.compare(dto.password, user.passwordHash)
    if (!isMatch) {
      throw new UnauthorizedException('Số điện thoại hoặc mật khẩu không chính xác')
    }

    const payload: JwtPayload = {
      sub: user.id,
      phone: user.phone,
      role: user.role,
    }

    const accessToken = await this.jwtService.signAsync(payload)

    const userProfile: UserProfileDto = {
      id: user.id,
      phone: user.phone,
      fullName: user.fullName,
      role: user.role,
      isActive: user.isActive,
    }

    return {
      accessToken,
      user: userProfile,
    }
  }

  /**
   * Cấp tài khoản nhân sự mới (Dành cho Chủ xưởng)
   */
  async createUser(dto: CreateUserDto): Promise<UserProfileDto> {
    const existing = await this.prisma.user.findUnique({
      where: { phone: dto.phone },
    })

    if (existing) {
      throw new ConflictException('Số điện thoại này đã được sử dụng')
    }

    const salt = await bcrypt.genSalt(10)
    const passwordHash = await bcrypt.hash(dto.password, salt)

    const newUser = await this.prisma.user.create({
      data: {
        phone: dto.phone,
        fullName: dto.fullName,
        passwordHash,
        role: dto.role,
      },
      select: {
        id: true,
        phone: true,
        fullName: true,
        role: true,
        isActive: true,
      },
    })

    return newUser
  }

  /**
   * Lấy thông tin tài khoản đang đăng nhập
   */
  async getProfile(userId: string): Promise<UserProfileDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        phone: true,
        fullName: true,
        role: true,
        isActive: true,
      },
    })

    if (!user) {
      throw new NotFoundException('Không tìm thấy thông tin nhân sự')
    }

    return user
  }

  /**
   * Nhân sự tự đổi mật khẩu tài khoản của mình
   */
  async changePassword(userId: string, dto: ChangePasswordDto): Promise<{ message: string }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    })

    if (!user) {
      throw new NotFoundException('Không tìm thấy thông tin tài khoản')
    }

    const isOldMatch = await bcrypt.compare(dto.oldPassword, user.passwordHash)
    if (!isOldMatch) {
      throw new BadRequestException('Mật khẩu hiện tại không chính xác')
    }

    const salt = await bcrypt.genSalt(10)
    const newPasswordHash = await bcrypt.hash(dto.newPassword, salt)

    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: newPasswordHash },
    })

    return { message: 'Đổi mật khẩu thành công' }
  }

  /**
   * [Chủ xưởng] Lấy danh sách nhân sự (hỗ trợ lọc theo Role để phân công công việc)
   */
  async getUsers(query: QueryUsersDto): Promise<UserProfileDto[]> {
    const whereCondition: any = {}

    if (query.role) {
      whereCondition.role = query.role
    }

    if (query.isActive !== undefined) {
      whereCondition.isActive = query.isActive
    }

    return this.prisma.user.findMany({
      where: whereCondition,
      select: {
        id: true,
        phone: true,
        fullName: true,
        role: true,
        isActive: true,
      },
      orderBy: { createdAt: 'desc' },
    })
  }

  /**
   * [Chủ xưởng] Khóa hoặc mở khóa tài khoản thợ
   */
  async updateUserStatus(targetUserId: string, isActive: boolean): Promise<UserProfileDto> {
    const targetUser = await this.prisma.user.findUnique({
      where: { id: targetUserId },
    })

    if (!targetUser) {
      throw new NotFoundException('Không tìm thấy nhân sự')
    }

    return this.prisma.user.update({
      where: { id: targetUserId },
      data: { isActive },
      select: {
        id: true,
        phone: true,
        fullName: true,
        role: true,
        isActive: true,
      },
    })
  }

  /**
   * [Chủ xưởng] Reset mật khẩu cho nhân sự khi họ quên
   */
  async resetPasswordByOwner(targetUserId: string, dto: ResetPasswordByOwnerDto): Promise<{ message: string }> {
    const targetUser = await this.prisma.user.findUnique({
      where: { id: targetUserId },
    })

    if (!targetUser) {
      throw new NotFoundException('Không tìm thấy nhân sự')
    }

    const salt = await bcrypt.genSalt(10)
    const passwordHash = await bcrypt.hash(dto.newPassword, salt)

    await this.prisma.user.update({
      where: { id: targetUserId },
      data: { passwordHash },
    })

    return { message: `Đã đặt lại mật khẩu cho nhân sự ${targetUser.fullName}` }
  }
}
