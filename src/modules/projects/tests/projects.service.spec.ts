import { Test, TestingModule } from '@nestjs/testing'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { BadRequestException } from '@nestjs/common'
import { ProjectStatus, UserRole } from '@prisma/client'
import { PrismaService } from '../../../database/prisma.service'
import { ProjectsService } from '../projects.service'

describe('ProjectsService', () => {
  let service: ProjectsService

  const mockPrisma = {
    project: {
      findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      update: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    auditLog: {
      create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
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
    it('trả status, số đo từng cửa, kích thước kính và giá cửa/tổng project', async () => {
      mockPrisma.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.QUOTED,
        unitPricePerM2: 2500000,
        totalAreaM2: 2.4,
        totalQuoted: 6000000,
        assignedTo: { id: 'surveyor-1', fullName: 'Surveyor', phone: '0900000000', role: 'SURVEYOR' },
        doors: [
          {
            id: 'door-1',
            code: 'D1',
            doorType: 'FIXED_WINDOW',
            rawWidth: 1200,
            rawHeight: 2000,
            quantity: 1,
            glassWidthTheory: 1128,
            glassHeightTheory: 1928,
            glassActualW: null,
            glassActualH: null,
            componentMeasurements: [
              {
                position: 'SINGLE',
                doorType: 'FIXED_WINDOW',
                rawWidth: 1200,
                rawHeight: 2000,
                glassWidthTheory: 1128,
                glassHeightTheory: 1928,
              },
            ],
            variantRule: {
              variantKey: 'FIX_NO_MULLION',
              requiresMullionDimension: false,
              components: [{ position: 'SINGLE', doorType: 'FIXED_WINDOW' }],
            },
            doorCutItems: [],
          },
        ],
        tasks: [],
        _count: { doors: 1, tasks: 0, qcTickets: 0 },
      })

      const result = await service.findOne('project-1')

      expect(result).toEqual(
        expect.objectContaining({
          status: ProjectStatus.QUOTED,
          totalAreaM2: 2.4,
          totalQuoted: 6000000,
          surveyProgress: { totalDoors: 1, measuredDoors: 1, unmeasuredDoors: 0 },
          pricingSummary: {
            totalAreaM2: 2.4,
            unitPricePerM2: 2500000,
            totalQuoted: 6000000,
          },
          doors: [
            expect.objectContaining({
              code: 'D1',
              rawWidth: 1200,
              rawHeight: 2000,
              componentMeasurements: [
                expect.objectContaining({
                  glassWidthTheory: 1128,
                  glassHeightTheory: 1928,
                }),
              ],
              costEstimation: {
                areaM2PerDoor: 2.4,
                quantity: 1,
                unitPricePerM2: 2500000,
                totalDoorPrice: 6000000,
              },
            }),
          ],
        }),
      )
      expect(mockPrisma.project.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'project-1' },
          include: expect.objectContaining({
            doors: expect.objectContaining({
              include: expect.objectContaining({ variantRule: true }),
            }),
          }),
        }),
      )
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
