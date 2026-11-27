/* eslint-disable @typescript-eslint/require-await */
/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion */

import { DoorType, ProjectStatus } from '@prisma/client'
import { Decimal } from '@prisma/client/runtime/client'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { QcEvidenceStorageService } from '../../qc/qc-evidence-storage.service'
import { DoorVariantImageStorageService } from '../../door-variants/door-variant-image-storage.service'
import { ProjectsService } from '../projects.service'

const mockAsync = () => jest.fn<(...args: unknown[]) => Promise<unknown>>()

describe('ProjectsService.getMaterialUsageStatistics', () => {
  const prisma = {
    door: { findMany: mockAsync() },
    aluminumSystemCatalog: { findMany: mockAsync() },
    glassTypeCatalog: { findMany: mockAsync() },
  }

  const evidenceStorage = {}
  const variantImageStorage = {
    createDownloadUrl: jest.fn<(key: string) => Promise<string>>(),
  }

  const service = new ProjectsService(
    prisma as unknown as PrismaService,
    evidenceStorage as unknown as QcEvidenceStorageService,
    undefined,
    undefined,
    undefined,
    undefined,
    variantImageStorage as unknown as DoorVariantImageStorageService,
  )

  beforeEach(() => {
    jest.clearAllMocks()
    variantImageStorage.createDownloadUrl.mockImplementation(async (key: string) => `https://b2.example.com/${key}`)
    prisma.aluminumSystemCatalog.findMany.mockResolvedValue([
      { system: 'XINGFA_65', name: 'Nhôm Xingfa hệ 65' },
      { system: 'SLIM_DOOR', name: 'Nhôm Slim' },
    ])
    prisma.glassTypeCatalog.findMany.mockResolvedValue([
      { glassType: 'TEMPERED_8MM', name: 'Kính cường lực 8mm' },
      { glassType: 'LAMINATED_8_38', name: 'Kính dán an toàn 8.38mm' },
    ])
  })

  it('ranks aluminum systems, glass types, and door variants by total quantity and calculates percentages', async () => {
    prisma.door.findMany.mockResolvedValue([
      {
        id: 'd1',
        projectId: 'p1',
        system: 'XINGFA_65',
        systemNameSnapshot: 'Nhôm Xingfa hệ 65',
        glassType: 'TEMPERED_8MM',
        glassNameSnapshot: 'Kính cường lực 8mm',
        variantRuleId: 'v1',
        doorType: DoorType.CASEMENT_DOOR,
        quantity: 4,
        rawWidth: new Decimal(1000),
        rawHeight: new Decimal(2000),
        componentMeasurements: null,
        variantRule: {
          id: 'v1',
          variantKey: 'DI_1_CANH',
          name: 'Cửa đi mở quay 1 cánh',
          imageKey: 'door-variants/di-1-canh.png',
        },
      },
      {
        id: 'd2',
        projectId: 'p2',
        system: 'XINGFA_65',
        systemNameSnapshot: null,
        glassType: 'LAMINATED_8_38',
        glassNameSnapshot: null,
        variantRuleId: 'v1',
        doorType: DoorType.CASEMENT_DOOR,
        quantity: 2,
        rawWidth: new Decimal(1000),
        rawHeight: new Decimal(2000),
        componentMeasurements: null,
        variantRule: {
          id: 'v1',
          variantKey: 'DI_1_CANH',
          name: 'Cửa đi mở quay 1 cánh',
          imageKey: 'door-variants/di-1-canh.png',
        },
      },
      {
        id: 'd3',
        projectId: 'p2',
        system: 'SLIM_DOOR',
        systemNameSnapshot: 'Nhôm Slim',
        glassType: 'TEMPERED_8MM',
        glassNameSnapshot: 'Kính cường lực 8mm',
        variantRuleId: 'v2',
        doorType: DoorType.CASEMENT_WINDOW,
        quantity: 2,
        rawWidth: new Decimal(1500),
        rawHeight: new Decimal(2000),
        componentMeasurements: null,
        variantRule: { id: 'v2', variantKey: 'DI_LUA_2_CANH', name: 'Cửa đi lùa 2 cánh' },
      },
    ])

    const res = await service.getMaterialUsageStatistics({})

    expect(res.summary.hasData).toBe(true)
    expect(res.summary.headline).toContain('Nhôm Xingfa hệ 65')
    expect(res.summary.headline).toContain('Kính cường lực 8mm')
    expect(res.summary.headline).toContain('Cửa đi mở quay 1 cánh')

    // Không trả về các con số đếm thô
    expect((res.summary as Record<string, unknown>).totalProjects).toBeUndefined()
    expect((res.summary as Record<string, unknown>).totalDoorQuantity).toBeUndefined()

    expect(res.aluminumSystems).toEqual([
      {
        rank: 1,
        system: 'XINGFA_65',
        name: 'Nhôm Xingfa hệ 65',
        popularityLevel: 'MOST_POPULAR',
        popularityLabel: 'Dùng nhiều nhất',
        isTopChoice: true,
      },
      {
        rank: 2,
        system: 'SLIM_DOOR',
        name: 'Nhôm Slim',
        popularityLevel: 'MEDIUM',
        popularityLabel: 'Trung bình',
        isTopChoice: false,
      },
    ])

    expect(res.glassTypes[0]).toEqual({
      rank: 1,
      glassType: 'TEMPERED_8MM',
      name: 'Kính cường lực 8mm',
      popularityLevel: 'MOST_POPULAR',
      popularityLabel: 'Dùng nhiều nhất',
      isTopChoice: true,
    })

    expect(res.doorVariants[0]).toEqual({
      rank: 1,
      variantRuleId: 'v1',
      variantKey: 'DI_1_CANH',
      doorType: DoorType.CASEMENT_DOOR,
      name: 'Cửa đi mở quay 1 cánh',
      imageKey: 'door-variants/di-1-canh.png',
      imageUrl: 'https://b2.example.com/door-variants/di-1-canh.png',
      popularityLevel: 'MOST_POPULAR',
      popularityLabel: 'Dùng nhiều nhất',
      isTopChoice: true,
    })
    expect(res.summary.topDoorVariant).toMatchObject({
      variantKey: 'DI_1_CANH',
      imageUrl: 'https://b2.example.com/door-variants/di-1-canh.png',
      popularityLevel: 'MOST_POPULAR',
    })

    expect(prisma.door.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          project: {
            status: { not: ProjectStatus.CANCELLED },
          },
        },
      }),
    )
  })

  it('handles empty doors list gracefully', async () => {
    prisma.door.findMany.mockResolvedValue([])

    const res = await service.getMaterialUsageStatistics({ excludeCancelled: false })

    expect(res).toEqual({
      summary: {
        hasData: false,
        headline: 'Chưa có dữ liệu sử dụng vật tư trong khoảng thời gian đã chọn.',
        topAluminumSystem: null,
        topGlassType: null,
        topDoorVariant: null,
      },
      aluminumSystems: [],
      glassTypes: [],
      doorVariants: [],
    })
  })
})
