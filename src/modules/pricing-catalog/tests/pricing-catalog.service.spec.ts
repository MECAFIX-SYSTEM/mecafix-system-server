import { BadRequestException, ConflictException } from '@nestjs/common'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { PricingCatalogService } from '../pricing-catalog.service'

describe('PricingCatalogService create catalog entries', () => {
  const aluminumSystemCatalog = {
    findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  }
  const glassTypeCatalog = {
    findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  }
  const auditLog = {
    create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  }
  const service = new PricingCatalogService({
    aluminumSystemCatalog,
    glassTypeCatalog,
    auditLog,
  } as unknown as PrismaService)

  const calculationFormula = {
    casementDoor: {
      singlePanel: { widthDeduction: 80, heightDeduction: 45, glassDeduction: 145 },
      doublePanel: { widthDeduction: 86, heightDeduction: 50, glassDeduction: 145 },
    },
    casementWindow: {
      singlePanel: { widthDeduction: 48, heightDeduction: 48, glassDeduction: 130 },
      doublePanel: { widthDeduction: 54, heightDeduction: 48, glassDeduction: 130 },
    },
    fixedWindow: { glassWidthDeduction: 72, glassHeightDeduction: 72 },
  }

  beforeEach(() => {
    jest.clearAllMocks()
    aluminumSystemCatalog.findUnique.mockResolvedValue(null)
    glassTypeCatalog.findUnique.mockResolvedValue({ glassType: 'TEMPERED_8MM', isActive: true })
    aluminumSystemCatalog.create.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve(data),
    )
    glassTypeCatalog.create.mockImplementation(({ data }: { data: Record<string, unknown> }) => Promise.resolve(data))
    auditLog.create.mockResolvedValue({})
  })

  it('creates a new aluminum system with its formula and audit record', async () => {
    const result = await service.createAluminumSystem(
      {
        system: 'XINGFA_100',
        name: 'Xingfa 100',
        defaultGlassType: 'TEMPERED_8MM',
        framePricePerM2: 2_100_000,
        calculationFormula,
      },
      'owner-1',
    )

    expect(result).toEqual(expect.objectContaining({ system: 'XINGFA_100', calculationFormula }))
    expect(aluminumSystemCatalog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ system: 'XINGFA_100', defaultGlassType: 'TEMPERED_8MM' }),
      }),
    )
    expect(auditLog.create).toHaveBeenCalled()
  })

  it('rejects duplicate aluminum system codes', async () => {
    aluminumSystemCatalog.findUnique.mockResolvedValue({ system: 'XINGFA_100' })

    await expect(
      service.createAluminumSystem(
        {
          system: 'XINGFA_100',
          name: 'Xingfa 100',
          defaultGlassType: 'TEMPERED_8MM',
          framePricePerM2: 2_100_000,
          calculationFormula,
        },
        'owner-1',
      ),
    ).rejects.toBeInstanceOf(ConflictException)
    expect(aluminumSystemCatalog.create).not.toHaveBeenCalled()
  })

  it('rejects a missing formula section', async () => {
    await expect(
      service.createAluminumSystem(
        {
          system: 'XINGFA_100',
          name: 'Xingfa 100',
          defaultGlassType: 'TEMPERED_8MM',
          framePricePerM2: 2_100_000,
          calculationFormula: { casementDoor: {} },
        },
        'owner-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException)
  })

  it('creates a new glass type with its price and audit record', async () => {
    glassTypeCatalog.findUnique.mockResolvedValueOnce(null)
    const result = await service.createGlassType(
      { glassType: 'LOW_E_GLASS_6MM', name: 'Kính Low-E 6mm', pricePerM2: 1_250_000 },
      'owner-1',
    )

    expect(result).toEqual(expect.objectContaining({ glassType: 'LOW_E_GLASS_6MM', name: 'Kính Low-E 6mm' }))
    expect(glassTypeCatalog.create).toHaveBeenCalled()
    expect(auditLog.create).toHaveBeenCalled()
  })

  it('rejects duplicate glass type codes', async () => {
    glassTypeCatalog.findUnique.mockResolvedValue({ glassType: 'LOW_E_GLASS_6MM' })

    await expect(
      service.createGlassType(
        { glassType: 'LOW_E_GLASS_6MM', name: 'Kính Low-E 6mm', pricePerM2: 1_250_000 },
        'owner-1',
      ),
    ).rejects.toBeInstanceOf(ConflictException)
    expect(glassTypeCatalog.create).not.toHaveBeenCalled()
  })
})
