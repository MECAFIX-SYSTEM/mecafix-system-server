import { Test, TestingModule } from '@nestjs/testing'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { BadRequestException } from '@nestjs/common'
import { ProjectStatus, UserRole } from '@prisma/client'
import { PrismaService } from '../../../database/prisma.service'
import { ProjectsService } from '../projects.service'

describe('ProjectsService', () => {
  let service: ProjectsService

  const mockTransaction = {
    project: {
      findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      update: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    auditLog: {
      create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
  }

  const mockPrisma = {
    project: {
      findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      update: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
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
        ProjectsService,
        {
          provide: PrismaService,
          useValue: mockPrisma,
        },
      ],
    }).compile()

    service = module.get<ProjectsService>(ProjectsService)
    jest.clearAllMocks()
  })

  describe('findAll', () => {
    it('tính totalAreaM2 từ toàn bộ số đo cửa và quantity thay vì giá trị lưu cũ', async () => {
      mockPrisma.project.findMany.mockResolvedValue([
        {
          id: 'project-1',
          status: ProjectStatus.SURVEYING,
          unitPricePerM2: 2500000,
          totalAreaM2: 99,
          doors: [
            {
              rawWidth: 1000,
              rawHeight: 1000,
              quantity: 2,
              componentMeasurements: null,
            },
            {
              rawWidth: 500,
              rawHeight: 1000,
              quantity: 1,
              componentMeasurements: null,
            },
          ],
          _count: { doors: 2, tasks: 0 },
        },
      ])

      await expect(service.findAll()).resolves.toEqual([
        {
          id: 'project-1',
          status: ProjectStatus.QUOTED,
          totalQuoted: 6250000,
          totalAreaM2: 2.5,
          unitPricePerM2: 2500000,
          _count: { doors: 2, tasks: 0 },
        },
      ])
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.objectContaining({
            doors: {
              select: {
                rawWidth: true,
                rawHeight: true,
                quantity: true,
                componentMeasurements: true,
                variantRule: {
                  select: {
                    requiresMullionDimension: true,
                    components: true,
                  },
                },
              },
            },
          }),
        }),
      )
      expect(mockPrisma.project.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'project-1' },
          data: expect.objectContaining({
            status: ProjectStatus.QUOTED,
            totalQuoted: expect.any(Object),
          }),
        }),
      )
    })
  })

  describe('findMyAssignedProjects', () => {
    it('chỉ lấy công trình được phân công trực tiếp cho surveyor và trả thông tin surveyor', async () => {
      const projects = [
        {
          id: 'project-1',
          status: ProjectStatus.SURVEYING,
          doors: [
            {
              id: 'door-1',
              code: 'D1',
              rawWidth: 0,
              rawHeight: 0,
              componentMeasurements: null,
              variantRule: {
                variantKey: 'FIX_NO_MULLION',
                name: 'Vách Fix không chia đố',
                requiresMullionDimension: false,
                components: [{ position: 'SINGLE', doorType: 'FIXED_WINDOW' }],
              },
            },
          ],
          assignedTo: {
            id: 'surveyor-1',
            fullName: 'Nguyễn Văn Thợ Đo',
            phone: '0900000000',
            role: 'SURVEYOR',
          },
        },
      ]
      mockPrisma.project.findMany.mockResolvedValue(projects)

      await expect(service.findMyAssignedProjects('surveyor-1')).resolves.toEqual([
        expect.objectContaining({
          doors: [
            expect.objectContaining({
              id: 'door-1',
              code: 'D1',
              measurementStatus: 'PENDING',
              variantRule: expect.objectContaining({ variantKey: 'FIX_NO_MULLION' }),
            }),
          ],
          surveyProgress: {
            totalDoors: 1,
            measuredDoors: 0,
            unmeasuredDoors: 1,
            canContinueSurvey: true,
            readyForTechnicalApproval: false,
          },
        }),
      ])
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { assignedToId: 'surveyor-1' },
          include: expect.objectContaining({
            assignedTo: {
              select: {
                id: true,
                fullName: true,
                phone: true,
                role: true,
              },
            },
          }),
        }),
      )
    })
  })

  describe('findOne', () => {
    it('trả variant từng cửa và tổng giá bằng tổng giá của các cửa', async () => {
      mockPrisma.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        name: 'Test project',
        clientName: 'Test Client',
        clientPhone: '0900000000',
        clientAddress: 'Test address',
        status: ProjectStatus.SURVEYING,
        createdAt: new Date('2026-10-01T00:00:00.000Z'),
        updatedAt: new Date('2026-10-02T00:00:00.000Z'),
        assignedTo: {
          id: 'surveyor-1',
          fullName: 'Nguyen Van A',
          phone: '0900000000',
          role: UserRole.SURVEYOR,
        },
        unitPricePerM2: 2500000,
        totalAreaM2: 3.118878,
        totalQuoted: 6048000,
        doors: [
          {
            id: 'door-1',
            code: 'D2',
            doorType: 'CASEMENT_DOOR',
            rawWidth: 700,
            rawHeight: 3456,
            quantity: 1,
            glassWidthTheory: 475,
            glassHeightTheory: 3266,
            componentMeasurements: [
              {
                position: 'SINGLE',
                doorType: 'CASEMENT_DOOR',
                rawWidth: 700,
                rawHeight: 3456,
                glassWidthTheory: 475,
                glassHeightTheory: 3266,
              },
            ],
            variantRule: {
              variantKey: 'DOOR_SINGLE',
              name: 'Cửa đi 1 cánh',
              ruleDescription: 'Cửa đi một cánh đơn',
              requiresMullionDimension: false,
              components: [{ position: 'SINGLE', doorType: 'CASEMENT_DOOR' }],
            },
          },
          {
            id: 'door-2',
            code: 'W6',
            doorType: 'CASEMENT_WINDOW',
            rawWidth: 567,
            rawHeight: 1234,
            quantity: 1,
            glassWidthTheory: 389,
            glassHeightTheory: 1056,
            componentMeasurements: [
              {
                position: 'SINGLE',
                doorType: 'CASEMENT_WINDOW',
                rawWidth: 567,
                rawHeight: 1234,
                glassWidthTheory: 389,
                glassHeightTheory: 1056,
              },
            ],
            variantRule: {
              variantKey: 'WIN_SINGLE',
              name: 'Cửa sổ 1 cánh',
              ruleDescription: 'Cửa sổ một cánh đơn',
              requiresMullionDimension: false,
              components: [{ position: 'SINGLE', doorType: 'CASEMENT_WINDOW' }],
            },
          },
        ],
      })

      const result = await service.findOne('project-1')

      expect(result).toEqual({
        id: 'project-1',
        code: 'PRJ-001',
        name: 'Test project',
        clientName: 'Test Client',
        clientPhone: '0900000000',
        clientAddress: 'Test address',
        status: ProjectStatus.QUOTED,
        assignedSurveyor: {
          id: 'surveyor-1',
          fullName: 'Nguyen Van A',
          phone: '0900000000',
          role: UserRole.SURVEYOR,
        },
        createdAt: new Date('2026-10-01T00:00:00.000Z'),
        updatedAt: new Date('2026-10-02T00:00:00.000Z'),
        doors: [
          {
            id: 'door-1',
            code: 'D2',
            doorType: 'CASEMENT_DOOR',
            rawWidthMm: 700,
            rawHeightMm: 3456,
            glassMeasurements: [
              {
                position: 'SINGLE',
                doorType: 'CASEMENT_DOOR',
                rawWidthMm: 700,
                rawHeightMm: 3456,
                glassWidthMm: 475,
                glassHeightMm: 3266,
              },
            ],
            totalDoorPrice: 6048000,
            variant: {
              variantKey: 'DOOR_SINGLE',
              name: 'Cửa đi 1 cánh',
              ruleDescription: 'Cửa đi một cánh đơn',
              requiresMullionDimension: false,
              components: [{ position: 'SINGLE', doorType: 'CASEMENT_DOOR' }],
            },
          },
          {
            id: 'door-2',
            code: 'W6',
            doorType: 'CASEMENT_WINDOW',
            rawWidthMm: 567,
            rawHeightMm: 1234,
            glassMeasurements: [
              {
                position: 'SINGLE',
                doorType: 'CASEMENT_WINDOW',
                rawWidthMm: 567,
                rawHeightMm: 1234,
                glassWidthMm: 389,
                glassHeightMm: 1056,
              },
            ],
            totalDoorPrice: 1749195,
            variant: {
              variantKey: 'WIN_SINGLE',
              name: 'Cửa sổ 1 cánh',
              ruleDescription: 'Cửa sổ một cánh đơn',
              requiresMullionDimension: false,
              components: [{ position: 'SINGLE', doorType: 'CASEMENT_WINDOW' }],
            },
          },
        ],
        totalAreaM2: 3.118878,
        totalQuoted: 7797195,
        totalProjectPrice: 7797195,
      })
      expect(mockPrisma.project.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'project-1' },
          select: expect.objectContaining({
            status: true,
            clientName: true,
            clientPhone: true,
            clientAddress: true,
            createdAt: true,
            updatedAt: true,
            assignedTo: {
              select: {
                id: true,
                fullName: true,
                phone: true,
                role: true,
              },
            },
            doors: expect.objectContaining({
              select: expect.objectContaining({
                rawWidth: true,
                rawHeight: true,
                componentMeasurements: true,
                variantRule: {
                  select: {
                    variantKey: true,
                    name: true,
                    ruleDescription: true,
                    requiresMullionDimension: true,
                    components: true,
                  },
                },
              }),
            }),
          }),
        }),
      )
      expect(mockPrisma.project.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'project-1' },
          data: expect.objectContaining({
            status: ProjectStatus.QUOTED,
            totalAreaM2: expect.any(Object),
            totalQuoted: expect.any(Object),
          }),
        }),
      )
    })
  })

  describe('updateUnitPrice', () => {
    it('updates project-specific unit price and recalculates the final quote', async () => {
      mockTransaction.project.findUnique.mockResolvedValue({
        id: 'project-1',
        status: ProjectStatus.QUOTED,
        unitPricePerM2: 2500000,
        doors: [
          {
            rawWidth: 1000,
            rawHeight: 1000,
            quantity: 2,
            componentMeasurements: [{ position: 'SINGLE', rawWidth: 1000, rawHeight: 1000 }],
            variantRule: {
              requiresMullionDimension: false,
              components: [{ position: 'SINGLE', doorType: 'CASEMENT_DOOR' }],
            },
          },
          {
            rawWidth: 500,
            rawHeight: 1000,
            quantity: 1,
            componentMeasurements: [{ position: 'SINGLE', rawWidth: 500, rawHeight: 1000 }],
            variantRule: {
              requiresMullionDimension: false,
              components: [{ position: 'SINGLE', doorType: 'CASEMENT_WINDOW' }],
            },
          },
        ],
      })
      mockTransaction.project.update.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.QUOTED,
        unitPricePerM2: 2200000,
        totalAreaM2: 2.5,
        totalQuoted: 5500000,
      })
      mockTransaction.auditLog.create.mockResolvedValue({})

      await expect(service.updateUnitPrice('project-1', { unitPricePerM2: 2200000 }, 'owner-1')).resolves.toEqual({
        message: 'Đã cập nhật đơn giá và tính lại báo giá cho dự án',
        project: {
          id: 'project-1',
          code: 'PRJ-001',
          status: ProjectStatus.QUOTED,
          unitPricePerM2: 2200000,
          totalAreaM2: 2.5,
          totalQuoted: 5500000,
        },
      })

      expect(mockTransaction.project.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'project-1' },
          data: expect.objectContaining({
            unitPricePerM2: expect.any(Object),
            totalAreaM2: expect.any(Object),
            totalQuoted: expect.any(Object),
          }),
        }),
      )
      expect(mockTransaction.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            userId: 'owner-1',
            action: 'UPDATE_PROJECT_UNIT_PRICE',
            targetId: 'project-1',
            metaData: expect.objectContaining({
              oldUnitPricePerM2: 2500000,
              newUnitPricePerM2: 2200000,
              totalAreaM2: 2.5,
              totalQuoted: 5500000,
            }),
          }),
        }),
      )
    })

    it('rejects quote adjustment until survey is complete and project is quoted', async () => {
      mockTransaction.project.findUnique.mockResolvedValue({
        id: 'project-1',
        status: ProjectStatus.SURVEYING,
        unitPricePerM2: 2500000,
        doors: [],
      })

      await expect(service.updateUnitPrice('project-1', { unitPricePerM2: 2200000 }, 'owner-1')).rejects.toThrow(
        'Chỉ được điều chỉnh đơn giá',
      )

      expect(mockTransaction.project.update).not.toHaveBeenCalled()
      expect(mockTransaction.auditLog.create).not.toHaveBeenCalled()
    })

    it('rejects a quoted project if any door is still unmeasured', async () => {
      mockTransaction.project.findUnique.mockResolvedValue({
        id: 'project-1',
        status: ProjectStatus.QUOTED,
        unitPricePerM2: 2500000,
        doors: [
          {
            rawWidth: 0,
            rawHeight: 0,
            quantity: 1,
            componentMeasurements: null,
            variantRule: {
              requiresMullionDimension: false,
              components: [{ position: 'SINGLE', doorType: 'CASEMENT_DOOR' }],
            },
          },
        ],
      })

      await expect(service.updateUnitPrice('project-1', { unitPricePerM2: 2200000 }, 'owner-1')).rejects.toThrow(
        'còn bộ cửa chưa nhập đủ số đo',
      )
      expect(mockTransaction.project.update).not.toHaveBeenCalled()
    })
  })

  describe('approveTechnical', () => {
    it('không cho duyệt sản xuất khi project chưa chuyển sang QUOTED', async () => {
      mockPrisma.project.findUnique.mockResolvedValue({
        id: 'project-1',
        status: ProjectStatus.SURVEYING,
        doors: [],
      })

      await expect(service.approveTechnical('project-1', {}, 'owner-1')).rejects.toThrow(BadRequestException)
      expect(mockPrisma.project.update).not.toHaveBeenCalled()
    })

    it('không cho duyệt sản xuất nếu còn cửa chưa đo đủ', async () => {
      mockPrisma.project.findUnique.mockResolvedValue({
        id: 'project-1',
        status: ProjectStatus.QUOTED,
        doors: [
          {
            rawWidth: 0,
            rawHeight: 0,
            componentMeasurements: null,
            variantRule: {
              requiresMullionDimension: true,
              components: [
                { position: 'TOP', doorType: 'FIXED_WINDOW' },
                { position: 'BOTTOM', doorType: 'FIXED_WINDOW' },
              ],
            },
          },
        ],
      })

      await expect(service.approveTechnical('project-1', {}, 'owner-1')).rejects.toThrow(
        'Còn 1 bộ cửa chưa có đủ số đo',
      )
      expect(mockPrisma.project.update).not.toHaveBeenCalled()
    })
  })

  describe('updateStatus', () => {
    it('không cho dùng endpoint status để bỏ qua bước duyệt kỹ thuật', async () => {
      mockPrisma.project.findUnique.mockResolvedValue({
        id: 'project-1',
        status: ProjectStatus.QUOTED,
        qcTickets: [],
        doors: [],
      })

      await expect(
        service.updateStatus('project-1', ProjectStatus.PRODUCTION_CONFIRMED, UserRole.SHOP_OWNER, 'owner-1'),
      ).rejects.toThrow('Sai luồng quy trình')
      expect(mockPrisma.project.update).not.toHaveBeenCalled()
    })
  })
})
