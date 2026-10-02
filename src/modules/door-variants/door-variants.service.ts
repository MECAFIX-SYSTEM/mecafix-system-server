/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { Injectable, NotFoundException, ConflictException, BadRequestException } from '@nestjs/common'
import { PrismaService } from '../../database/prisma.service'
import { CreateDoorVariantDto } from './dto/create-door-variant.dto'
import { UpdateDoorVariantDto } from './dto/update-door-variant.dto'
import { FilterDoorVariantDto } from './dto/filter-door-variant.dto'
import { DoorType } from '@prisma/client'

@Injectable()
export class DoorVariantsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Tạo mới một quy tắc biến thể cửa
   */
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

    let finalComponents = dto.components ?? []

    // 1. Nếu có chia đố: Bắt buộc truyền components và tối thiểu 2 khoang (trừ khoang lưới GRID)
    if (dto.requiresMullionDimension === true) {
      if (!dto.components || dto.components.length === 0) {
        throw new BadRequestException(
          'Biến thể có chia đố (requiresMullionDimension: true) bắt buộc phải khai báo mảng components!',
        )
      }

      const isGrid = dto.components.some((c) => c.position.toUpperCase() === 'GRID')
      if (!isGrid && dto.components.length < 2) {
        throw new BadRequestException(
          'Biến thể có chia đố / đa khoang bắt buộc phải có ít nhất 2 component thành phần!',
        )
      }
    }
    // 2. Nếu không chia đố (cửa đơn): Đồng nhất luôn có 1 component dạng SINGLE
    else {
      if (finalComponents.length === 0) {
        // Suy luận doorType cho component từ variantKey nếu client không truyền
        let inferredType: DoorType = DoorType.CASEMENT_DOOR
        const key = dto.variantKey.toUpperCase()
        if (key.startsWith('FIX_')) inferredType = DoorType.FIXED_WINDOW
        else if (key.startsWith('WIN_')) inferredType = DoorType.CASEMENT_WINDOW

        finalComponents = [{ position: 'SINGLE', doorType: inferredType }]
      } else if (finalComponents.length > 1) {
        throw new BadRequestException(
          'Biến thể không chia đố (requiresMullionDimension: false) chỉ được phép có tối đa 1 component!',
        )
      }
    }

    return this.prisma.doorVariantRule.create({
      data: {
        variantKey: dto.variantKey.trim().toUpperCase(),
        name: dto.name.trim(),
        // XÓA DÒNG NÀY: doorType: null,
        ruleDescription: dto.ruleDescription.trim(),
        surveyorFormGuide: dto.surveyorFormGuide ?? '',
        requiresMullionDimension: dto.requiresMullionDimension,
        components: finalComponents as any,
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
        ...(filter.isActive !== undefined && { isActive: filter.isActive }),
        ...(filter.doorType && {
          // BỎ CÁI NÀY: OR: [ { doorType: filter.doorType }, { components: ... } ]
          // CHỈ GIỮ LẠI TÌM TRONG COMPONENTS:
          components: {
            array_contains: [{ doorType: filter.doorType }],
          },
        }),
      },
      orderBy: [{ variantKey: 'asc' }],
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
    const rule = await this.prisma.doorVariantRule.findUnique({ where: { id } })
    if (!rule) throw new NotFoundException('Không tìm thấy quy tắc biến thể cửa để cập nhật')

    // 1. Kiểm tra trùng lặp variantKey nếu có cập nhật key
    const newVariantKey = dto.variantKey ? dto.variantKey.trim().toUpperCase() : rule.variantKey
    if (dto.variantKey && newVariantKey !== rule.variantKey) {
      const duplicateKey = await this.prisma.doorVariantRule.findUnique({
        where: { variantKey: newVariantKey },
      })
      if (duplicateKey) {
        throw new ConflictException(`Mã '${dto.variantKey}' đã được sử dụng bởi biến thể khác`)
      }
    }

    // 2. Xác định trạng thái cờ chia đố và danh sách components sau cập nhật
    const effectiveRequiresMullion =
      dto.requiresMullionDimension !== undefined ? dto.requiresMullionDimension : rule.requiresMullionDimension

    let finalComponents = dto.components !== undefined ? dto.components : (rule.components as any[]) || []

    // 3. Validate theo quy tắc đồng nhất components
    if (effectiveRequiresMullion === true) {
      // Có chia đố: Bắt buộc có components và tối thiểu 2 phần tử (trừ trường hợp GRID)
      if (!finalComponents || finalComponents.length === 0) {
        throw new BadRequestException(
          'Biến thể có chia đố (requiresMullionDimension: true) bắt buộc phải có mảng components!',
        )
      }
      const isGrid = finalComponents.some((c: any) => c.position?.toUpperCase() === 'GRID')
      if (!isGrid && finalComponents.length < 2) {
        throw new BadRequestException(
          'Biến thể có chia đố / đa khoang bắt buộc phải có ít nhất 2 component thành phần!',
        )
      }
    } else {
      // Không chia đố: Đồng nhất luôn có 1 component dạng SINGLE
      if (!finalComponents || finalComponents.length === 0) {
        let inferredType: DoorType = DoorType.CASEMENT_DOOR
        if (newVariantKey.startsWith('FIX_')) inferredType = DoorType.FIXED_WINDOW
        else if (newVariantKey.startsWith('WIN_')) inferredType = DoorType.CASEMENT_WINDOW

        finalComponents = [{ position: 'SINGLE', doorType: inferredType }]
      } else if (finalComponents.length > 1) {
        throw new BadRequestException(
          'Biến thể không chia đố (requiresMullionDimension: false) chỉ được phép có tối đa 1 component!',
        )
      }
    }

    // 4. Lưu cập nhật (bỏ qua doorType ở root, lưu components đồng nhất)
    return this.prisma.doorVariantRule.update({
      where: { id },
      data: {
        ...(dto.variantKey && { variantKey: newVariantKey }),
        ...(dto.name && { name: dto.name.trim() }),
        ...(dto.ruleDescription && { ruleDescription: dto.ruleDescription.trim() }),
        ...(dto.surveyorFormGuide !== undefined && { surveyorFormGuide: dto.surveyorFormGuide }),
        ...(dto.requiresMullionDimension !== undefined && {
          requiresMullionDimension: dto.requiresMullionDimension,
        }),
        components: finalComponents as any,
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
