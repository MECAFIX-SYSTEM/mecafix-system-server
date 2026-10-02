import { Injectable, NotFoundException, ConflictException } from '@nestjs/common'
import { PrismaService } from '../../database/prisma.service'
import { CreateDoorVariantDto } from './dto/create-door-variant.dto'
import { UpdateDoorVariantDto } from './dto/update-door-variant.dto'
import { FilterDoorVariantDto } from './dto/filter-door-variant.dto'

@Injectable()
export class DoorVariantsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Tạo mới một quy tắc biến thể cửa
   */
  async create(dto: CreateDoorVariantDto) {
    const existing = await this.prisma.doorVariantRule.findUnique({
      where: { variantKey: dto.variantKey.trim().toUpperCase() },
    })

    if (existing) {
      throw new ConflictException(`Biến thể với key '${dto.variantKey}' đã tồn tại trong hệ thống!`)
    }

    return this.prisma.doorVariantRule.create({
      data: {
        variantKey: dto.variantKey.trim().toUpperCase(),
        name: dto.name.trim(),
        doorType: dto.doorType,
        ruleDescription: dto.ruleDescription.trim(),
        surveyorFormGuide: dto.surveyorFormGuide ?? '', // <--- Thêm trường này
        requiresMullionDimension: dto.requiresMullionDimension ?? false,
        isActive: dto.isActive ?? true,
      },
    })
  }

  /**
   * Lấy danh sách quy tắc biến thể (có hỗ trợ lọc theo loại cửa & isActive)
   */
  async findAll(filter: FilterDoorVariantDto) {
    return this.prisma.doorVariantRule.findMany({
      where: {
        ...(filter.doorType && { doorType: filter.doorType }),
        ...(filter.isActive !== undefined && { isActive: filter.isActive }),
      },
      orderBy: [{ doorType: 'asc' }, { variantKey: 'asc' }],
    })
  }

  /**
   * Xem chi tiết 1 quy tắc theo ID hoặc theo variantKey
   */
  async findOne(id: string) {
    const rule = await this.prisma.doorVariantRule.findUnique({
      where: { id },
      include: {
        _count: {
          select: { doors: true },
        },
      },
    })

    if (!rule) {
      throw new NotFoundException('Không tìm thấy quy tắc biến thể cửa')
    }

    return rule
  }

  /**
   * Xem chi tiết theo variantKey
   */
  async findByKey(variantKey: string) {
    const rule = await this.prisma.doorVariantRule.findUnique({
      where: { variantKey: variantKey.trim().toUpperCase() },
    })

    if (!rule) {
      throw new NotFoundException(`Không tìm thấy quy tắc với key '${variantKey}'`)
    }

    return rule
  }

  /**
   * Cập nhật quy tắc biến thể
   */
  async update(id: string, dto: UpdateDoorVariantDto) {
    const rule = await this.prisma.doorVariantRule.findUnique({
      where: { id },
    })

    if (!rule) {
      throw new NotFoundException('Không tìm thấy quy tắc biến thể cửa để cập nhật')
    }

    if (dto.variantKey && dto.variantKey.trim().toUpperCase() !== rule.variantKey) {
      const duplicateKey = await this.prisma.doorVariantRule.findUnique({
        where: { variantKey: dto.variantKey.trim().toUpperCase() },
      })
      if (duplicateKey) {
        throw new ConflictException(`Mã '${dto.variantKey}' đã được sử dụng bởi biến thể khác`)
      }
    }

    return this.prisma.doorVariantRule.update({
      where: { id },
      data: {
        ...(dto.variantKey && { variantKey: dto.variantKey.trim().toUpperCase() }),
        ...(dto.name && { name: dto.name.trim() }),
        ...(dto.doorType && { doorType: dto.doorType }),
        ...(dto.ruleDescription && { ruleDescription: dto.ruleDescription.trim() }),
        ...(dto.surveyorFormGuide !== undefined && { surveyorFormGuide: dto.surveyorFormGuide }), // <--- Thêm trường này
        ...(dto.requiresMullionDimension !== undefined && {
          requiresMullionDimension: dto.requiresMullionDimension,
        }),
        ...(dto.isActive !== undefined && { isActive: dto.isActive }),
      },
    })
  }

  /**
   * Xóa quy tắc biến thể (Nếu đã có bộ cửa liên kết thì chỉ chuyển isActive = false)
   */
  async remove(id: string) {
    const rule = await this.prisma.doorVariantRule.findUnique({
      where: { id },
      include: {
        _count: { select: { doors: true } },
      },
    })

    if (!rule) {
      throw new NotFoundException('Không tìm thấy quy tắc biến thể để xóa')
    }

    if (rule._count.doors > 0) {
      // Đã có dữ liệu cửa dùng biến thể này -> Soft delete bằng cách tắt active
      await this.prisma.doorVariantRule.update({
        where: { id },
        data: { isActive: false },
      })
      return {
        message: `Quy tắc này đang được áp dụng cho ${rule._count.doors} bộ cửa, hệ thống đã tự động chuyển sang trạng thái Vô hiệu hóa (isActive: false) thay vì xóa cứng.`,
      }
    }

    await this.prisma.doorVariantRule.delete({
      where: { id },
    })

    return { message: `Đã xóa hoàn toàn quy tắc biến thể '${rule.name}'` }
  }
}
