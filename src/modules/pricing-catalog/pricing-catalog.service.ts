import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { AluminumSystem, GlassType, Prisma } from '@prisma/client'
import { PrismaService } from '../../database/prisma.service'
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

@Injectable()
export class PricingCatalogService {
  constructor(private readonly prisma: PrismaService) {}

  listAluminumSystems(includeUnverified = false) {
    return this.prisma.aluminumSystemCatalog.findMany({
      where: includeUnverified ? undefined : { isActive: true, formulaVerified: true },
      orderBy: { name: 'asc' },
    })
  }

  async updateAluminumSystem(system: AluminumSystem, dto: UpdateAluminumSystemDto, actorId: string) {
    const current = await this.prisma.aluminumSystemCatalog.findUnique({ where: { system } })
    if (!current) throw new NotFoundException(`Chưa cấu hình danh mục hệ nhôm ${system}`)

    const formula = dto.calculationFormula ?? current.calculationFormula
    const formulaVerified = dto.formulaVerified ?? current.formulaVerified
    if (formulaVerified && !hasCompleteCalculationFormula(formula)) {
      throw new BadRequestException(
        'Không thể xác nhận công thức: cần khai báo đủ công thức cửa đi, cửa sổ cho 1/2 cánh và vách cố định.',
      )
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
        ...(dto.formulaVerified !== undefined && { formulaVerified: dto.formulaVerified }),
        ...(dto.isSamplePrice !== undefined && { isSamplePrice: dto.isSamplePrice }),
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
      ...(dto.formulaVerified !== undefined && { formulaVerified: dto.formulaVerified }),
      ...(dto.isSamplePrice !== undefined && { isSamplePrice: dto.isSamplePrice }),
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

  async updateGlassType(glassType: GlassType, dto: UpdateGlassTypeDto, actorId: string) {
    const current = await this.prisma.glassTypeCatalog.findUnique({ where: { glassType } })
    if (!current) throw new NotFoundException(`Chưa cấu hình danh mục kính ${glassType}`)

    const updated = await this.prisma.glassTypeCatalog.update({
      where: { glassType },
      data: {
        ...(dto.pricePerM2 !== undefined && { pricePerM2: new Prisma.Decimal(dto.pricePerM2) }),
        ...(dto.isSamplePrice !== undefined && { isSamplePrice: dto.isSamplePrice }),
        ...(dto.isActive !== undefined && { isActive: dto.isActive }),
      },
    })

    const changes: Prisma.InputJsonObject = {
      ...(dto.pricePerM2 !== undefined && { pricePerM2: dto.pricePerM2 }),
      ...(dto.isSamplePrice !== undefined && { isSamplePrice: dto.isSamplePrice }),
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
