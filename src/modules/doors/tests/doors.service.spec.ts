import { Test, TestingModule } from '@nestjs/testing'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { AluminumSystem, DoorType, GlassType, ProjectStatus, UserRole } from '@prisma/client'
import { PrismaService } from '../../../database/prisma.service'
import { DoorsService } from '../doors.service'

describe('DoorsService', () => {
  let service: DoorsService

  const componentMeasurements = [
    {
      position: 'TOP',
      doorType: DoorType.FIXED_WINDOW,
      rawWidth: 800,
      rawHeight: 500,
      glassWidthTheory: 728,
      glassHeightTheory: 428,
    },
    {
      position: 'BOTTOM',
      doorType: DoorType.FIXED_WINDOW,
      rawWidth: 1200,
      rawHeight: 1800,
      glassWidthTheory: 1128,
      glassHeightTheory: 1728,
    },
  ]

  const savedDoor = {
    id: 'door-1',
    projectId: 'project-1',
    code: 'FIX1',
    doorType: DoorType.FIXED_WINDOW,
    system: 'XINGFA_65',
    openingDirection: 'FIXED',
    rawWidth: 1200,
    rawHeight: 2300,
    quantity: 1,
    componentMeasurements,
    glassWidthTheory: 728,
    glassHeightTheory: 428,
    project: {
      id: 'project-1',
      assignedToId: 'surveyor-1',
      status: ProjectStatus.SURVEYING,
      system: 'XINGFA_65',
      customConfig: null,
      unitPricePerM2: 2500000,
    },
    variantRule: {
      variantKey: 'FIX_HORIZONTAL_MULLION',
      requiresMullionDimension: true,
      components: [
        { position: 'TOP', doorType: DoorType.FIXED_WINDOW },
        { position: 'BOTTOM', doorType: DoorType.FIXED_WINDOW },
      ],
    },
  }

  const mockTransaction = {
    doorCutItem: {
      deleteMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    door: {
      update: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      deleteMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      createMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    project: {
      update: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
  }

  const mockPrisma = {
    door: {
      findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      update: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    project: {
      findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    doorVariantRule: {
      findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    aluminumProfile: {
      findFirst: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    auditLog: {
      create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    $transaction: jest.fn(async (callback: (tx: typeof mockTransaction) => Promise<unknown>) =>
      callback(mockTransaction),
    ),
  }

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DoorsService,
        {
          provide: PrismaService,
          useValue: mockPrisma,
        },
      ],
    }).compile()

    service = module.get<DoorsService>(DoorsService)
    jest.clearAllMocks()
    mockTransaction.project.update.mockImplementation((args: unknown) =>
      Promise.resolve({
        status: (args as { data: { status: ProjectStatus } }).data.status,
      }),
    )
  })

  describe('findByProject', () => {
    it('returns compact door measurements and per-door prices', async () => {
      mockPrisma.project.findUnique.mockResolvedValue({
        id: 'project-1',
        unitPricePerM2: 2500000,
      })
      mockPrisma.door.findMany.mockResolvedValue([
        {
          id: 'door-1',
          code: 'D1',
          doorType: DoorType.FIXED_WINDOW,
          rawWidth: 1200,
          rawHeight: 2000,
          quantity: 1,
          glassWidthTheory: 1128,
          glassHeightTheory: 1928,
          componentMeasurements: [
            {
              position: 'SINGLE',
              doorType: DoorType.FIXED_WINDOW,
              rawWidth: 1200,
              rawHeight: 2000,
              glassWidthTheory: 1128,
              glassHeightTheory: 1928,
            },
          ],
        },
      ])

      await expect(service.findByProject('project-1')).resolves.toEqual([
        {
          id: 'door-1',
          code: 'D1',
          doorType: DoorType.FIXED_WINDOW,
          widthMm: 1200,
          heightMm: 2000,
          glassMeasurements: [{ position: 'SINGLE', widthMm: 1128, heightMm: 1928 }],
          totalDoorPrice: 6000000,
        },
      ])
      expect(mockPrisma.door.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          select: expect.objectContaining({
            componentMeasurements: true,
            rawWidth: true,
            rawHeight: true,
          }),
        }),
      )
    })
  })

  describe('presetDoors', () => {
    const project = {
      id: 'project-1',
      status: ProjectStatus.SURVEYING,
      system: AluminumSystem.XINGFA_65,
      glassType: GlassType.TEMPERED_8MM,
    }

    it('requires panel count for a single casement door', async () => {
      mockPrisma.project.findUnique.mockResolvedValue(project)
      mockPrisma.doorVariantRule.findMany.mockResolvedValue([
        {
          id: 'rule-1',
          variantKey: 'WIN_SWING',
          name: 'Cửa sổ mở',
          requiresMullionDimension: false,
          components: [{ position: 'SINGLE', doorType: DoorType.CASEMENT_WINDOW }],
        },
      ])

      await expect(
        service.presetDoors(
          'project-1',
          {
            totalDoors: 1,
            doors: [{ code: 'W1', doorType: DoorType.CASEMENT_WINDOW, variantKey: 'WIN_SWING' }],
          },
          'owner-1',
        ),
      ).rejects.toThrow('numPanels bắt buộc là 1 hoặc 2')

      expect(mockPrisma.$transaction).not.toHaveBeenCalled()
    })

    it('persists panel counts per opening component and omits fixed components', async () => {
      mockPrisma.project.findUnique.mockResolvedValue(project)
      mockPrisma.doorVariantRule.findMany.mockResolvedValue([
        {
          id: 'rule-1',
          variantKey: 'DOOR_SPLIT',
          name: 'Cửa chia đố',
          requiresMullionDimension: true,
          components: [
            { position: 'TOP', doorType: DoorType.FIXED_WINDOW },
            { position: 'BOTTOM', doorType: DoorType.CASEMENT_DOOR },
            { position: 'SIDE', doorType: DoorType.CASEMENT_WINDOW },
          ],
        },
      ])
      mockTransaction.door.deleteMany.mockResolvedValue({})
      mockTransaction.door.createMany.mockResolvedValue({ count: 1 })
      mockTransaction.door.findMany.mockResolvedValue([])
      mockTransaction.project.update.mockResolvedValue({})
      mockPrisma.auditLog.create.mockResolvedValue({})

      await service.presetDoors(
        'project-1',
        {
          totalDoors: 1,
          doors: [
            {
              code: 'D1',
              doorType: DoorType.CASEMENT_DOOR,
              variantKey: 'DOOR_SPLIT',
              componentPanels: [
                { position: 'bottom', numPanels: 1 },
                { position: 'SIDE', numPanels: 2 },
              ],
            },
          ],
        },
        'owner-1',
      )

      expect(mockTransaction.door.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            numPanels: null,
            componentPanels: [
              { position: 'BOTTOM', numPanels: 1 },
              { position: 'SIDE', numPanels: 2 },
            ],
          }),
        ],
      })
    })
  })

  describe('update', () => {
    it('tính cửa một component theo doorType được khai báo trong component', async () => {
      const singleComponentDoor = {
        ...savedDoor,
        doorType: DoorType.CASEMENT_WINDOW,
        variantRule: {
          variantKey: 'WIN_1P_SWING',
          requiresMullionDimension: false,
          components: [{ position: 'SINGLE', doorType: DoorType.CASEMENT_WINDOW }],
        },
      }
      mockPrisma.door.findUnique.mockResolvedValue(singleComponentDoor)
      mockPrisma.aluminumProfile.findFirst.mockResolvedValue({ id: 'profile-1' })
      mockTransaction.doorCutItem.deleteMany.mockResolvedValue({})
      mockTransaction.door.update.mockImplementation((args: unknown) => {
        const data = (args as { data: { componentMeasurements: Array<Record<string, unknown>> } }).data
        return Promise.resolve({ ...singleComponentDoor, ...data })
      })
      mockTransaction.door.findMany.mockResolvedValue([
        {
          rawWidth: 850,
          rawHeight: 2150,
          quantity: 1,
          componentMeasurements: [
            {
              position: 'SINGLE',
              doorType: DoorType.CASEMENT_WINDOW,
              rawWidth: 850,
              rawHeight: 2150,
              glassWidthTheory: 672,
              glassHeightTheory: 1972,
            },
          ],
        },
      ])
      mockTransaction.project.update.mockResolvedValue({})
      mockPrisma.auditLog.create.mockResolvedValue({})

      const result = await service.update(
        'door-1',
        { componentMeasurements: [{ position: 'SINGLE', rawWidth: 850, rawHeight: 2150 }] },
        'surveyor-1',
        UserRole.SURVEYOR,
      )

      expect(mockTransaction.door.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            componentMeasurements: [
              expect.objectContaining({
                position: 'SINGLE',
                doorType: DoorType.CASEMENT_WINDOW,
                glassWidthTheory: 672,
                glassHeightTheory: 1972,
              }),
            ],
          }),
        }),
      )
      expect(result.costEstimation).toEqual({
        areaM2PerDoor: 1.8275,
        quantity: 1,
        unitPricePerM2: 2500000,
        totalDoorPrice: 4568750,
      })
    })

    it('tính riêng từng khoang chia đố, cộng diện tích và lưu số đo kính', async () => {
      mockPrisma.door.findUnique.mockResolvedValue(savedDoor)
      mockPrisma.aluminumProfile.findFirst.mockResolvedValue({ id: 'profile-1' })
      mockTransaction.doorCutItem.deleteMany.mockResolvedValue({})
      mockTransaction.door.update.mockResolvedValue(savedDoor)
      mockTransaction.door.findMany.mockResolvedValue([
        {
          rawWidth: 1200,
          rawHeight: 2300,
          quantity: 1,
          componentMeasurements,
        },
      ])
      mockTransaction.project.update.mockResolvedValue({})
      mockPrisma.auditLog.create.mockResolvedValue({})

      const result = await service.update(
        'door-1',
        {
          componentMeasurements: [
            { position: 'TOP', rawWidth: 800, rawHeight: 500 },
            { position: 'BOTTOM', rawWidth: 1200, rawHeight: 1800 },
          ],
        },
        'surveyor-1',
        UserRole.SURVEYOR,
      )

      expect(mockTransaction.door.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            rawWidth: expect.any(Object),
            rawHeight: expect.any(Object),
            componentMeasurements: [
              expect.objectContaining({
                position: 'TOP',
                glassWidthTheory: 728,
                glassHeightTheory: 428,
              }),
              expect.objectContaining({
                position: 'BOTTOM',
                glassWidthTheory: 1128,
                glassHeightTheory: 1728,
              }),
            ],
          }),
        }),
      )
      expect(mockTransaction.project.update).toHaveBeenCalled()
      expect(mockTransaction.project.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: ProjectStatus.QUOTED,
            totalAreaM2: expect.any(Object),
            totalQuoted: expect.any(Object),
          }),
        }),
      )
      expect(result.projectStatus).toBe(ProjectStatus.QUOTED)
      expect(result.costEstimation).toEqual({
        areaM2PerDoor: 2.56,
        quantity: 1,
        unitPricePerM2: 2500000,
        totalDoorPrice: 6400000,
      })
    })

    it('uses the saved panel count separately for each split-door component', async () => {
      const splitDoor = {
        ...savedDoor,
        doorType: DoorType.CASEMENT_WINDOW,
        numPanels: null,
        componentPanels: [
          { position: 'TOP', numPanels: 1 },
          { position: 'BOTTOM', numPanels: 2 },
        ],
        componentMeasurements: null,
        variantRule: {
          variantKey: 'WINDOW_SPLIT',
          requiresMullionDimension: true,
          components: [
            { position: 'TOP', doorType: DoorType.CASEMENT_WINDOW },
            { position: 'BOTTOM', doorType: DoorType.CASEMENT_WINDOW },
          ],
        },
      }
      mockPrisma.door.findUnique.mockResolvedValue(splitDoor)
      mockPrisma.aluminumProfile.findFirst.mockResolvedValue({ id: 'profile-1' })
      mockTransaction.doorCutItem.deleteMany.mockResolvedValue({})
      mockTransaction.door.update.mockImplementation((args: unknown) =>
        Promise.resolve({ ...splitDoor, ...(args as { data: object }).data }),
      )
      mockTransaction.door.findMany.mockResolvedValue([
        {
          rawWidth: 800,
          rawHeight: 2000,
          quantity: 1,
          componentMeasurements: [
            {
              position: 'TOP',
              doorType: DoorType.CASEMENT_WINDOW,
              rawWidth: 800,
              rawHeight: 800,
              glassWidthTheory: 622,
              glassHeightTheory: 622,
            },
            {
              position: 'BOTTOM',
              doorType: DoorType.CASEMENT_WINDOW,
              rawWidth: 800,
              rawHeight: 1200,
              glassWidthTheory: 243,
              glassHeightTheory: 1022,
            },
          ],
        },
      ])
      mockTransaction.project.update.mockResolvedValue({})
      mockPrisma.auditLog.create.mockResolvedValue({})

      await service.update(
        'door-1',
        {
          componentMeasurements: [
            { position: 'TOP', rawWidth: 800, rawHeight: 800 },
            { position: 'BOTTOM', rawWidth: 800, rawHeight: 1200 },
          ],
        },
        'surveyor-1',
        UserRole.SURVEYOR,
      )

      expect(mockTransaction.door.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            componentMeasurements: [
              expect.objectContaining({ position: 'TOP', glassWidthTheory: 622 }),
              expect.objectContaining({ position: 'BOTTOM', glassWidthTheory: 243 }),
            ],
          }),
        }),
      )
    })

    it('calculates a fixed transom and a two-panel door leaf with their own formulas', async () => {
      const splitDoor = {
        ...savedDoor,
        doorType: DoorType.CASEMENT_DOOR,
        numPanels: null,
        componentPanels: [{ position: 'BOTTOM', numPanels: 2 }],
        componentMeasurements: null,
        variantRule: {
          variantKey: 'DOOR_TRANSOM_FIX_2P',
          requiresMullionDimension: true,
          components: [
            { position: 'TOP', doorType: DoorType.FIXED_WINDOW },
            { position: 'BOTTOM', doorType: DoorType.CASEMENT_DOOR },
          ],
        },
      }
      mockPrisma.door.findUnique.mockResolvedValue(splitDoor)
      mockPrisma.aluminumProfile.findFirst.mockResolvedValue({ id: 'profile-1' })
      mockTransaction.doorCutItem.deleteMany.mockResolvedValue({})
      mockTransaction.door.update.mockImplementation((args: unknown) =>
        Promise.resolve({ ...splitDoor, ...(args as { data: object }).data }),
      )
      mockTransaction.door.findMany.mockResolvedValue([
        {
          rawWidth: 1200,
          rawHeight: 2300,
          quantity: 1,
          componentMeasurements: [],
        },
      ])
      mockTransaction.project.update.mockResolvedValue({})
      mockPrisma.auditLog.create.mockResolvedValue({})

      await service.update(
        'door-1',
        {
          componentMeasurements: [
            { position: 'TOP', rawWidth: 1200, rawHeight: 500 },
            { position: 'BOTTOM', rawWidth: 1200, rawHeight: 1800 },
          ],
        },
        'surveyor-1',
        UserRole.SURVEYOR,
      )

      expect(mockTransaction.door.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            componentMeasurements: [
              expect.objectContaining({
                position: 'TOP',
                doorType: DoorType.FIXED_WINDOW,
                glassWidthTheory: 1128,
                glassHeightTheory: 428,
              }),
              expect.objectContaining({
                position: 'BOTTOM',
                doorType: DoorType.CASEMENT_DOOR,
                glassWidthTheory: 969,
                glassHeightTheory: 1605,
              }),
            ],
          }),
        }),
      )
    })

    it('giữ SURVEYING nếu vẫn còn cửa khác chưa đo đủ', async () => {
      mockPrisma.door.findUnique.mockResolvedValue(savedDoor)
      mockPrisma.aluminumProfile.findFirst.mockResolvedValue({ id: 'profile-1' })
      mockTransaction.doorCutItem.deleteMany.mockResolvedValue({})
      mockTransaction.door.update.mockResolvedValue(savedDoor)
      mockTransaction.door.findMany.mockResolvedValue([
        {
          rawWidth: 1200,
          rawHeight: 2300,
          quantity: 1,
          componentMeasurements,
          variantRule: savedDoor.variantRule,
        },
        {
          rawWidth: 0,
          rawHeight: 0,
          quantity: 1,
          componentMeasurements: null,
          variantRule: savedDoor.variantRule,
        },
      ])
      mockTransaction.project.update.mockResolvedValue({})
      mockPrisma.auditLog.create.mockResolvedValue({})

      const result = await service.update(
        'door-1',
        {
          componentMeasurements: [
            { position: 'TOP', rawWidth: 800, rawHeight: 500 },
            { position: 'BOTTOM', rawWidth: 1200, rawHeight: 1800 },
          ],
        },
        'surveyor-1',
        UserRole.SURVEYOR,
      )

      expect(mockTransaction.project.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: ProjectStatus.SURVEYING }),
        }),
      )
      expect(result.projectStatus).toBe(ProjectStatus.SURVEYING)
    })

    it('từ chối cập nhật nếu surveyor không được phân công công trình', async () => {
      mockPrisma.door.findUnique.mockResolvedValue(savedDoor)

      await expect(
        service.update('door-1', { rawWidth: 1000, rawHeight: 2000 }, 'surveyor-other', UserRole.SURVEYOR),
      ).rejects.toThrow('Bạn không được phân công khảo sát công trình này')

      expect(mockTransaction.door.update).not.toHaveBeenCalled()
    })

    it('cho phép nhập nhiều khoang cho biến thể GRID', async () => {
      const gridDoor = {
        ...savedDoor,
        variantRule: {
          variantKey: 'FIX_COMBINED_MULLION',
          requiresMullionDimension: true,
          components: [{ position: 'GRID', doorType: DoorType.FIXED_WINDOW }],
        },
      }
      const gridMeasurements = [
        {
          position: 'GRID_1',
          doorType: DoorType.FIXED_WINDOW,
          rawWidth: 600,
          rawHeight: 800,
          glassWidthTheory: 528,
          glassHeightTheory: 728,
        },
        {
          position: 'GRID_2',
          doorType: DoorType.FIXED_WINDOW,
          rawWidth: 700,
          rawHeight: 900,
          glassWidthTheory: 628,
          glassHeightTheory: 828,
        },
      ]
      mockPrisma.door.findUnique.mockResolvedValue(gridDoor)
      mockPrisma.aluminumProfile.findFirst.mockResolvedValue({ id: 'profile-1' })
      mockTransaction.doorCutItem.deleteMany.mockResolvedValue({})
      mockTransaction.door.update.mockResolvedValue({ ...gridDoor, componentMeasurements: gridMeasurements })
      mockTransaction.door.findMany.mockResolvedValue([
        {
          rawWidth: 700,
          rawHeight: 1700,
          quantity: 1,
          componentMeasurements: gridMeasurements,
        },
      ])
      mockTransaction.project.update.mockResolvedValue({})
      mockPrisma.auditLog.create.mockResolvedValue({})

      const result = await service.update(
        'door-1',
        {
          componentMeasurements: [
            { position: 'GRID_1', rawWidth: 600, rawHeight: 800 },
            { position: 'GRID_2', rawWidth: 700, rawHeight: 900 },
          ],
        },
        'surveyor-1',
        UserRole.SURVEYOR,
      )

      expect(mockTransaction.door.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            componentMeasurements: expect.arrayContaining([
              expect.objectContaining({ position: 'GRID_1', glassWidthTheory: 528 }),
              expect.objectContaining({ position: 'GRID_2', glassWidthTheory: 628 }),
            ]),
          }),
        }),
      )
      expect(result.costEstimation.areaM2PerDoor).toBe(1.11)
    })
  })

  describe('verifyGlass', () => {
    it('xác nhận kích thước kính riêng cho từng khoang chia đố', async () => {
      mockPrisma.door.findUnique.mockResolvedValue(savedDoor)
      mockPrisma.door.update.mockResolvedValue(savedDoor)
      mockPrisma.auditLog.create.mockResolvedValue({})

      const result = await service.verifyGlass(
        'door-1',
        {
          componentGlassMeasurements: [
            { position: 'TOP', glassActualW: 728, glassActualH: 428 },
            { position: 'BOTTOM', glassActualW: 1128, glassActualH: 1735 },
          ],
        },
        'fabricator-1',
      )

      expect(mockPrisma.door.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            isGlassVerified: true,
            componentMeasurements: expect.arrayContaining([
              expect.objectContaining({ position: 'TOP', glassActualW: 728, glassActualH: 428 }),
              expect.objectContaining({ position: 'BOTTOM', glassActualW: 1128, glassActualH: 1735 }),
            ]),
          }),
        }),
      )
      expect(result.warning).toContain('BOTTOM')
    })
  })
})
