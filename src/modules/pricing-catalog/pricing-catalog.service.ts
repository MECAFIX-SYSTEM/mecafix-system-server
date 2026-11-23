import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma, type AluminumSystemCatalog, type GlassTypeCatalog } from '@prisma/client'
import { PrismaService } from '../../database/prisma.service'
import { CreateAluminumSystemDto } from './dto/create-aluminum-system.dto'
import { CreateGlassTypeDto } from './dto/create-glass-type.dto'
import { UpdateAluminumSystemDto } from './dto/update-aluminum-system.dto'
import { UpdateGlassTypeDto } from './dto/update-glass-type.dto'

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasPanelFormula(value: unknown): boolean {
  if (!isRecord(value)) return false
  return ['singlePanel', 'doublePanel'].every((key) => {
    const panel = value[key]
    return (
      isRecord(panel) &&
      isNonNegativeNumber(panel.widthDeduction) &&
      isNonNegativeNumber(panel.heightDeduction) &&
      isNonNegativeNumber(panel.glassDeduction)
    )
  })
}

function hasCompleteCalculationFormula(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value.casementDoor) || !isRecord(value.casementWindow)) return false
  if (!hasPanelFormula(value.casementDoor) || !hasPanelFormula(value.casementWindow)) return false
  return (
    isRecord(value.fixedWindow) &&
    isNonNegativeNumber(value.fixedWindow.glassWidthDeduction) &&
    isNonNegativeNumber(value.fixedWindow.glassHeightDeduction)
  )
}

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
}

@Injectable()
export class PricingCatalogService {
  constructor(private readonly prisma: PrismaService) {}

  listAluminumSystems(includeInactive = false) {
    return this.prisma.aluminumSystemCatalog.findMany({
      where: includeInactive ? undefined : { isActive: true },
      orderBy: { name: 'asc' },
    })
  }

  async createAluminumSystem(dto: CreateAluminumSystemDto, actorId: string) {
    if (!hasCompleteCalculationFormula(dto.calculationFormula)) {
      throw new BadRequestException('Công thức cần khai báo đủ cửa đi, cửa sổ cho 1/2 cánh và vách cố định.')
    }
    const [existing, defaultGlass] = await Promise.all([
      this.prisma.aluminumSystemCatalog.findUnique({ where: { system: dto.system } }),
      this.prisma.glassTypeCatalog.findUnique({ where: { glassType: dto.defaultGlassType } }),
    ])
    if (existing) throw new ConflictException(`Hệ nhôm ${dto.system} đã tồn tại.`)
    if (!defaultGlass?.isActive) {
      throw new BadRequestException(`Loại kính mặc định ${dto.defaultGlassType} chưa được bật trong danh mục.`)
    }

    let created: AluminumSystemCatalog
    try {
      created = await this.prisma.aluminumSystemCatalog.create({
        data: {
          system: dto.system,
          name: dto.name.trim(),
          defaultGlassType: dto.defaultGlassType,
          framePricePerM2: new Prisma.Decimal(dto.framePricePerM2),
          calculationFormula: dto.calculationFormula as Prisma.InputJsonValue,
          isActive: dto.isActive ?? true,
        },
      })
    } catch (error) {
      if (isUniqueConstraintError(error)) throw new ConflictException(`Hệ nhôm ${dto.system} đã tồn tại.`)
      throw error
    }
    await this.prisma.auditLog.create({
      data: {
        userId: actorId,
        action: 'CREATE_ALUMINUM_SYSTEM_CATALOG',
        targetEntity: 'AluminumSystemCatalog',
        targetId: dto.system,
        metaData: {
          system: dto.system,
          name: dto.name.trim(),
          defaultGlassType: dto.defaultGlassType,
          framePricePerM2: dto.framePricePerM2,
          isActive: dto.isActive ?? true,
        },
      },
    })
    return created
  }

  async updateAluminumSystem(system: string, dto: UpdateAluminumSystemDto, actorId: string) {
    const current = await this.prisma.aluminumSystemCatalog.findUnique({ where: { system } })
    if (!current) throw new NotFoundException(`Chưa cấu hình danh mục hệ nhôm ${system}`)

    if (dto.calculationFormula && !hasCompleteCalculationFormula(dto.calculationFormula)) {
      throw new BadRequestException('Công thức cần khai báo đủ cửa đi, cửa sổ cho 1/2 cánh và vách cố định.')
    }
    if (dto.defaultGlassType !== undefined) {
      const glass = await this.prisma.glassTypeCatalog.findUnique({ where: { glassType: dto.defaultGlassType } })
      if (!glass?.isActive) {
        throw new BadRequestException(`Loại kính mặc định ${dto.defaultGlassType} chưa được bật trong danh mục.`)
      }
    }

    const updated = await this.prisma.aluminumSystemCatalog.update({
      where: { system },
      data: {
        ...(dto.name !== undefined && { name: dto.name.trim() }),
        ...(dto.defaultGlassType !== undefined && { defaultGlassType: dto.defaultGlassType }),
        ...(dto.framePricePerM2 !== undefined && {
          framePricePerM2: new Prisma.Decimal(dto.framePricePerM2),
        }),
        ...(dto.calculationFormula !== undefined && {
          calculationFormula: dto.calculationFormula as Prisma.InputJsonValue,
        }),
        ...(dto.isActive !== undefined && { isActive: dto.isActive }),
      },
    })

    const changes: Prisma.InputJsonObject = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.defaultGlassType !== undefined && { defaultGlassType: dto.defaultGlassType }),
      ...(dto.framePricePerM2 !== undefined && { framePricePerM2: dto.framePricePerM2 }),
      ...(dto.calculationFormula !== undefined && {
        calculationFormula: dto.calculationFormula as Prisma.InputJsonValue,
      }),
      ...(dto.isActive !== undefined && { isActive: dto.isActive }),
    }

    await this.prisma.auditLog.create({
      data: {
        userId: actorId,
        action: 'UPDATE_ALUMINUM_SYSTEM_CATALOG',
        targetEntity: 'AluminumSystemCatalog',
        targetId: system,
        metaData: { changes },
      },
    })

    return updated
  }

  listGlassTypes(includeInactive = false) {
    return this.prisma.glassTypeCatalog.findMany({
      where: includeInactive ? undefined : { isActive: true },
      orderBy: { glassType: 'asc' },
    })
  }

  async createGlassType(dto: CreateGlassTypeDto, actorId: string) {
    const existing = await this.prisma.glassTypeCatalog.findUnique({ where: { glassType: dto.glassType } })
    if (existing) throw new ConflictException(`Loại kính ${dto.glassType} đã tồn tại.`)

    let created: GlassTypeCatalog
    try {
      created = await this.prisma.glassTypeCatalog.create({
        data: {
          glassType: dto.glassType,
          name: dto.name.trim(),
          pricePerM2: new Prisma.Decimal(dto.pricePerM2),
          isActive: dto.isActive ?? true,
        },
      })
    } catch (error) {
      if (isUniqueConstraintError(error)) throw new ConflictException(`Loại kính ${dto.glassType} đã tồn tại.`)
      throw error
    }
    await this.prisma.auditLog.create({
      data: {
        userId: actorId,
        action: 'CREATE_GLASS_TYPE_CATALOG',
        targetEntity: 'GlassTypeCatalog',
        targetId: dto.glassType,
        metaData: {
          glassType: dto.glassType,
          name: dto.name.trim(),
          pricePerM2: dto.pricePerM2,
          isActive: dto.isActive ?? true,
        },
      },
    })
    return created
  }

  async updateGlassType(glassType: string, dto: UpdateGlassTypeDto, actorId: string) {
    const current = await this.prisma.glassTypeCatalog.findUnique({ where: { glassType } })
    if (!current) throw new NotFoundException(`Chưa cấu hình danh mục kính ${glassType}`)

    const updated = await this.prisma.glassTypeCatalog.update({
      where: { glassType },
      data: {
        ...(dto.pricePerM2 !== undefined && { pricePerM2: new Prisma.Decimal(dto.pricePerM2) }),
        ...(dto.isActive !== undefined && { isActive: dto.isActive }),
      },
    })

    const changes: Prisma.InputJsonObject = {
      ...(dto.pricePerM2 !== undefined && { pricePerM2: dto.pricePerM2 }),
      ...(dto.isActive !== undefined && { isActive: dto.isActive }),
    }

    await this.prisma.auditLog.create({
      data: {
        userId: actorId,
        action: 'UPDATE_GLASS_TYPE_CATALOG',
        targetEntity: 'GlassTypeCatalog',
        targetId: glassType,
        metaData: { changes },
      },
    })

    return updated
  }
}
