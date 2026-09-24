/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import { Injectable, NotFoundException, ConflictException } from '@nestjs/common'
import { PrismaService } from '../../database/prisma.service'
import { CreateProfileDto, UpdateProfileDto, QueryProfilesDto } from './dto/profile.dto'
import { CreateHardwareDto, UpdateHardwareDto, QueryHardwaresDto } from './dto/hardware.dto'

@Injectable()
export class MasterDataService {
  constructor(private readonly prisma: PrismaService) {}

  // =========================================================================
  // 1. NGHIỆP VỤ QUẢN LÝ THANH NHÔM PROFILE
  // =========================================================================

  async createProfile(dto: CreateProfileDto) {
    const existing = await this.prisma.aluminumProfile.findUnique({
      where: { code: dto.code },
    })
    if (existing) {
      throw new ConflictException(`Mã thanh nhôm profile '${dto.code}' đã tồn tại`)
    }

    return this.prisma.aluminumProfile.create({
      data: {
        code: dto.code,
        system: dto.system,
        name: dto.name,
        standardLengthMm: dto.standardLengthMm,
        weightPerMeter: dto.weightPerMeter,
        costPricePerMeter: dto.costPricePerMeter,
        deductionRules: dto.deductionRules ?? {},
      },
    })
  }

  async getProfiles(query: QueryProfilesDto) {
    const whereCondition: any = {}

    if (query.system) {
      whereCondition.system = query.system
    }

    if (query.keyword) {
      whereCondition.OR = [
        { code: { contains: query.keyword, mode: 'insensitive' } },
        { name: { contains: query.keyword, mode: 'insensitive' } },
      ]
    }

    return this.prisma.aluminumProfile.findMany({
      where: whereCondition,
      orderBy: { code: 'asc' },
    })
  }

  async getProfileById(id: string) {
    const profile = await this.prisma.aluminumProfile.findUnique({
      where: { id },
    })
    if (!profile) {
      throw new NotFoundException('Không tìm thấy thông tin thanh nhôm')
    }
    return profile
  }

  async updateProfile(id: string, dto: UpdateProfileDto) {
    await this.getProfileById(id)

    return this.prisma.aluminumProfile.update({
      where: { id },
      data: {
        ...(dto.name && { name: dto.name }),
        ...(dto.weightPerMeter !== undefined && { weightPerMeter: dto.weightPerMeter }),
        ...(dto.costPricePerMeter !== undefined && { costPricePerMeter: dto.costPricePerMeter }),
        ...(dto.deductionRules && { deductionRules: dto.deductionRules }),
      },
    })
  }

  async deleteProfile(id: string) {
    await this.getProfileById(id)
    await this.prisma.aluminumProfile.delete({ where: { id } })
    return { message: 'Đã xóa thanh nhôm profile thành công' }
  }

  // =========================================================================
  // 2. NGHIỆP VỤ QUẢN LÝ PHỤ KIỆN & VẬT TƯ (HARDWARE)
  // =========================================================================

  async createHardware(dto: CreateHardwareDto) {
    const existing = await this.prisma.hardwareItem.findUnique({
      where: { sku: dto.sku },
    })
    if (existing) {
      throw new ConflictException(`Mã phụ kiện SKU '${dto.sku}' đã tồn tại`)
    }

    return this.prisma.hardwareItem.create({
      data: {
        sku: dto.sku,
        name: dto.name,
        category: dto.category,
        unit: dto.unit,
        costPrice: dto.costPrice,
        sellingPrice: dto.sellingPrice,
      },
    })
  }

  async getHardwares(query: QueryHardwaresDto) {
    const whereCondition: any = {}

    if (query.category) {
      whereCondition.category = query.category
    }

    if (query.keyword) {
      whereCondition.OR = [
        { sku: { contains: query.keyword, mode: 'insensitive' } },
        { name: { contains: query.keyword, mode: 'insensitive' } },
      ]
    }

    return this.prisma.hardwareItem.findMany({
      where: whereCondition,
      orderBy: { category: 'asc' },
    })
  }

  async getHardwareById(id: string) {
    const item = await this.prisma.hardwareItem.findUnique({
      where: { id },
    })
    if (!item) {
      throw new NotFoundException('Không tìm thấy phụ kiện/vật tư')
    }
    return item
  }

  async updateHardware(id: string, dto: UpdateHardwareDto) {
    await this.getHardwareById(id)

    return this.prisma.hardwareItem.update({
      where: { id },
      data: dto,
    })
  }

  async deleteHardware(id: string) {
    await this.getHardwareById(id)
    await this.prisma.hardwareItem.delete({ where: { id } })
    return { message: 'Đã xóa phụ kiện/vật tư thành công' }
  }
}
