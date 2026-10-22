import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { AluminumSystem, DoorType, Prisma, ProfileRole, ProjectStatus } from '@prisma/client'
import { PrismaService } from '../../database/prisma.service'

import { CreateAluminumProfileDto } from './dto/create-aluminum-profile.dto'
import { UpdateAluminumProfileDto } from './dto/update-aluminum-profile.dto'
import { FilterAluminumProfileDto } from './dto/filter-aluminum-profile.dto'
import { resolveProfileQuantities, resolveStandardLengthMm } from 'src/common/constant/aluminum.constants'
import { buildCutItems } from '../doorCutItem/cut-item-builder'
// Chỉnh đường dẫn cho đúng vị trí file cut-item-builder.ts trong project của bạn

/** Số mã dự án tối đa hiện trong thông báo lỗi khi chặn xóa */
const MAX_PROJECT_CODES_IN_MESSAGE = 10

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
    const pieceAllowanceMm = dto.pieceAllowanceMm ?? 0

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
        pieceAllowanceMm,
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
          pieceAllowanceMm,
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
        ...(dto.pieceAllowanceMm !== undefined && { pieceAllowanceMm: dto.pieceAllowanceMm }),
      },
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'UPDATE_ALUMINUM_PROFILE',
        targetEntity: 'ProfileProductionRule',
        targetId: id,
        metaData: {
          ...dto,
          verticalQty,
          horizontalQty,
          pieceAllowanceMmBefore: Number(current.pieceAllowanceMm),
          pieceAllowanceMmAfter: Number(updated.pieceAllowanceMm),
        },
      },
    })

    return updated
  }

  /**
   * Mã các dự án QUOTED sẽ chọn cây này khi chạy xem trước / chốt sản xuất.
   * Dự án QUOTED chưa lưu CutListPlan vào DB, sơ đồ được tính tại chỗ từ buildCutItems,
   * nên phải bóc tách lại để biết dự án đó có dùng cây này không (không chạy tối ưu, không ghi DB).
   */
  private async findQuotedProjectCodesUsingRule(ruleId: string): Promise<string[]> {
    const quoted = await this.prisma.project.findMany({
      where: { status: ProjectStatus.QUOTED },
      select: { id: true, code: true },
      orderBy: { code: 'asc' },
    })

    const codes: string[] = []
    for (const project of quoted) {
      try {
        const items = await buildCutItems(this.prisma, project.id)
        if (items.some((item) => item.ruleId === ruleId)) codes.push(project.code)
      } catch {
        // Dự án này vốn đã lỗi dữ liệu (thiếu cây khác, chưa đủ số đo...), không tính là đang dùng cây này
      }
    }
    return codes
  }

  /**
   * Xóa loại cây nhôm.
   * Trước khi xóa, kiểm tra toàn bộ dự án trong hệ thống:
   *   1. Dự án đã chốt: có CutListPlan / DoorCutItem lưu trong DB trỏ tới ruleId.
   *   2. Dự án QUOTED: sơ đồ cắt tính tại chỗ (xem trước) có chọn cây này.
   * Có dự án nào đang dùng thì ném 409 kèm danh sách mã dự án. Không có thì cho xóa.
   * (CutListPlan / DoorCutItem chỉ trỏ logic, không có FK, nên phải tự chặn để tránh mồ côi dữ liệu.)
   */
  async remove(id: string, userId: string) {
    const rule = await this.findOne(id)

    const [plans, cutItems] = await Promise.all([
      this.prisma.cutListPlan.findMany({ where: { ruleId: id }, select: { projectId: true } }),
      this.prisma.doorCutItem.findMany({ where: { ruleId: id }, select: { projectId: true } }),
    ])
    const savedProjectIds = [...new Set([...plans, ...cutItems].map((x) => x.projectId))]
    const savedProjects = savedProjectIds.length
      ? await this.prisma.project.findMany({
          where: { id: { in: savedProjectIds } },
          select: { code: true },
        })
      : []

    const quotedCodes = await this.findQuotedProjectCodesUsingRule(id)

    const codes = [...new Set([...savedProjects.map((p) => p.code), ...quotedCodes])].sort()
    if (codes.length > 0) {
      const shown = codes.slice(0, MAX_PROJECT_CODES_IN_MESSAGE).join(', ')
      const more =
        codes.length > MAX_PROJECT_CODES_IN_MESSAGE
          ? ` và ${codes.length - MAX_PROJECT_CODES_IN_MESSAGE} dự án khác`
          : ''
      throw new ConflictException(
        `Không thể xóa cây nhôm '${rule.profileCode}': đang được dùng trong sơ đồ cắt của ${codes.length} dự án (${shown}${more})!`,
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
