import { Injectable, UnauthorizedException, ConflictException, NotFoundException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import * as bcrypt from 'bcrypt'
import { PrismaService } from '../../database/prisma.service'
import { LoginDto } from './dto/login.dto'
import { CreateUserDto } from './dto/create-user.dto'
import { LoginResponseDto, UserProfileDto } from './dto/auth-response.dto'
import { JwtPayload } from './jwt.strategy'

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
}
