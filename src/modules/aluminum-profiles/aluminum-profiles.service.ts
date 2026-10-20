import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { AluminumSystem, DoorType, Prisma, ProfileRole } from '@prisma/client'
import { PrismaService } from '../../database/prisma.service'

import { CreateAluminumProfileDto } from './dto/create-aluminum-profile.dto'
import { UpdateAluminumProfileDto } from './dto/update-aluminum-profile.dto'
import { FilterAluminumProfileDto } from './dto/filter-aluminum-profile.dto'
import { resolveProfileQuantities, resolveStandardLengthMm } from 'src/common/constant/aluminum.constants'

@Injectable()
export class AluminumProfilesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Kiểm tra các ràng buộc nghiệp vụ trên bộ giá trị cuối cùng (sau khi merge với dữ liệu cũ) */
  private validateCombination(
    system: AluminumSystem,
    customSystemName: string | null,
    doorType: DoorType,
    role: ProfileRole,
  ) {
    if (system === AluminumSystem.OTHER_SYSTEM && !customSystemName) {
      throw new BadRequestException('Khi system là OTHER_SYSTEM, bắt buộc phải truyền customSystemName!')
    }
    if (doorType === DoorType.FIXED_WINDOW && role === ProfileRole.SASH) {
      throw new BadRequestException('Vách FIXED_WINDOW không có cánh, không thể khai báo role = SASH!')
    }
  }

  async create(dto: CreateAluminumProfileDto, userId: string) {
    const profileCode = dto.profileCode.trim().toUpperCase()
    const system = dto.system ?? AluminumSystem.XINGFA_65
    const customSystemName = system === AluminumSystem.OTHER_SYSTEM ? (dto.customSystemName?.trim() ?? null) : null

    this.validateCombination(system, customSystemName, dto.doorType, dto.role)

    const existing = await this.prisma.profileProductionRule.findUnique({ where: { profileCode } })
    if (existing) {
      throw new ConflictException(`Mã cây nhôm '${profileCode}' đã tồn tại trong hệ thống!`)
    }

    // Số thanh tự suy ra: khung bao cửa đi = 2 đứng + 1 ngang, còn lại = 2 đứng + 2 ngang
    const { verticalQty, horizontalQty } = resolveProfileQuantities(dto.doorType, dto.role)

    const created = await this.prisma.profileProductionRule.create({
      data: {
        profileCode,
        profileName: dto.profileName.trim(),
        system,
        customSystemName,
        standardLengthMm: resolveStandardLengthMm(system, dto.standardLengthMm),
        doorType: dto.doorType,
        role: dto.role,
        supportedSwing: dto.supportedSwing,
        verticalQty,
        horizontalQty,
      },
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'CREATE_ALUMINUM_PROFILE',
        targetEntity: 'ProfileProductionRule',
        targetId: created.id,
        metaData: {
          profileCode,
          system,
          doorType: dto.doorType,
          role: dto.role,
          supportedSwing: dto.supportedSwing,
          verticalQty,
          horizontalQty,
        },
      },
    })

    return created
  }

  async findAll(filter: FilterAluminumProfileDto) {
    const keyword = filter.keyword?.trim()
    const where: Prisma.ProfileProductionRuleWhereInput = {
      ...(filter.system && { system: filter.system }),
      ...(filter.doorType && { doorType: filter.doorType }),
      ...(filter.role && { role: filter.role }),
      ...(filter.supportedSwing && { supportedSwing: filter.supportedSwing }),
      ...(keyword && {
        OR: [
          { profileCode: { contains: keyword, mode: 'insensitive' } },
          { profileName: { contains: keyword, mode: 'insensitive' } },
        ],
      }),
    }

    return this.prisma.profileProductionRule.findMany({
      where,
      orderBy: [{ system: 'asc' }, { doorType: 'asc' }, { role: 'asc' }, { profileCode: 'asc' }],
    })
  }

  async findOne(id: string) {
    const rule = await this.prisma.profileProductionRule.findUnique({ where: { id } })
    if (!rule) throw new NotFoundException('Không tìm thấy loại cây nhôm')
    return rule
  }

  async update(id: string, dto: UpdateAluminumProfileDto, userId: string) {
    const current = await this.findOne(id)

    const system = dto.system ?? current.system
    const rawCustomName = dto.customSystemName !== undefined ? dto.customSystemName : current.customSystemName
    const customSystemName = system === AluminumSystem.OTHER_SYSTEM ? rawCustomName?.trim() || null : null
    const doorType = dto.doorType ?? current.doorType
    const role = dto.role ?? current.role

    this.validateCombination(system, customSystemName, doorType, role)

    // Tính lại số thanh theo doorType + role sau khi merge
    const { verticalQty, horizontalQty } = resolveProfileQuantities(doorType, role)

    let profileCode: string | undefined
    if (dto.profileCode !== undefined) {
      profileCode = dto.profileCode.trim().toUpperCase()
      if (profileCode !== current.profileCode) {
        const duplicate = await this.prisma.profileProductionRule.findUnique({ where: { profileCode } })
        if (duplicate) throw new ConflictException(`Mã cây nhôm '${profileCode}' đã được sử dụng`)
      }
    }

    const updated = await this.prisma.profileProductionRule.update({
      where: { id },
      data: {
        ...(profileCode && { profileCode }),
        ...(dto.profileName && { profileName: dto.profileName.trim() }),
        system,
        customSystemName,
        ...(dto.standardLengthMm !== undefined && { standardLengthMm: dto.standardLengthMm }),
        doorType,
        role,
        ...(dto.supportedSwing && { supportedSwing: dto.supportedSwing }),
        verticalQty,
        horizontalQty,
      },
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'UPDATE_ALUMINUM_PROFILE',
        targetEntity: 'ProfileProductionRule',
        targetId: id,
        metaData: { ...dto, verticalQty, horizontalQty },
      },
    })

    return updated
  }

  /**
   * Xóa loại cây nhôm. DoorCutItem / CutListPlan chỉ trỏ logic (không có FK) tới ruleId,
   * nên phải tự chặn xóa khi đã có dữ liệu cắt dùng loại cây này, tránh mồ côi dữ liệu.
   */
  async remove(id: string, userId: string) {
    const rule = await this.findOne(id)

    const [cutItems, cutPlans] = await Promise.all([
      this.prisma.doorCutItem.count({ where: { ruleId: id } }),
      this.prisma.cutListPlan.count({ where: { ruleId: id } }),
    ])
    if (cutItems > 0 || cutPlans > 0) {
      throw new ConflictException(
        `Cây nhôm '${rule.profileCode}' đã được dùng trong ${cutItems} chi tiết cắt và ${cutPlans} sơ đồ cắt, không thể xóa!`,
      )
    }

    await this.prisma.profileProductionRule.delete({ where: { id } })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'DELETE_ALUMINUM_PROFILE',
        targetEntity: 'ProfileProductionRule',
        targetId: id,
        metaData: { profileCode: rule.profileCode, profileName: rule.profileName },
      },
    })

    return { message: `Đã xóa thành công loại cây nhôm ${rule.profileCode}` }
  }
}
