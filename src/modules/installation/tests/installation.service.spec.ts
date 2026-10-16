/* eslint-disable @typescript-eslint/no-unused-vars */
/* eslint-disable @typescript-eslint/no-unsafe-return */
/* eslint-disable @typescript-eslint/no-unsafe-call */

import { Test, TestingModule } from '@nestjs/testing'
import { InstallationService } from '../installation.service'
import { PrismaService } from '../../../database/prisma.service'
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { TaskStatus, TaskType, ProjectStatus } from '@prisma/client'
import { SubmitSiteQcDto } from '../dto/submit-site-qc.dto'
import { StartInstallationDto } from '../dto/start-installation.dto'

describe('InstallationService', () => {
  let service: InstallationService
  let prisma: PrismaService

  const mockPrisma = {
    task: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    project: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    door: {
      findFirst: jest.fn(),
    },
    qcTicket: {
      create: jest.fn(),
    },
    auditLog: {
      create: jest.fn(),
    },
    $transaction: jest.fn((callback: (tx: unknown) => unknown) => callback(mockPrisma)),
  }

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        InstallationService,
        {
          provide: PrismaService,
          useValue: mockPrisma,
        },
      ],
    }).compile()

    service = module.get<InstallationService>(InstallationService)
    prisma = module.get<PrismaService>(PrismaService)
    jest.clearAllMocks()
  })

  describe('startInstallation', () => {
    it('nên ném NotFoundException nếu Task không tồn tại', async () => {
      mockPrisma.task.findUnique.mockResolvedValue(null)

      const dto: StartInstallationDto = {
        checkItems: {},
        evidenceImages: ['url'],
      }

      await expect(service.startInstallation('invalid-id', dto, 'user-1')).rejects.toThrow(NotFoundException)
    })

    it('nên ném ForbiddenException nếu thợ khác cố tình nhận việc', async () => {
      mockPrisma.task.findUnique.mockResolvedValue({
        id: 'task-1',
        assignedToId: 'user-assigned',
        taskType: TaskType.ON_SITE_INSTALLATION,
        project: { status: ProjectStatus.READY_TO_SHIP },
      })

      const dto: StartInstallationDto = {
        checkItems: {},
        evidenceImages: ['url'],
      }

      await expect(service.startInstallation('task-1', dto, 'user-other')).rejects.toThrow(ForbiddenException)
    })
  })

  describe('submitSiteQc (QC Blocking)', () => {
    const mockEvidenceImages = {
      overallImage: 'overall.jpg',
      wallJointImage: 'wall-joint.jpg',
      cornerJointImage: 'corner-joint.jpg',
      levelNivoImage: 'nivo.jpg',
    }

    it('bắt buộc phải có failReason nếu QC đánh rớt isPassed = false', async () => {
      mockPrisma.project.findUnique.mockResolvedValue({ id: 'prj-1' })
      mockPrisma.door.findFirst.mockResolvedValue({ id: 'door-1', code: 'D-01', projectId: 'prj-1' })

      const dto: SubmitSiteQcDto = {
        doorId: 'door-1',
        isPassed: false,
        checkItems: { nivo: false },
        evidenceImages: mockEvidenceImages,
        failReason: '',
      }

      await expect(service.submitSiteQc('prj-1', dto, 'qc-user-1')).rejects.toThrow(BadRequestException)
    })

    it('nên phạt Task về REWORK khi QC đánh rớt', async () => {
      mockPrisma.project.findUnique.mockResolvedValue({ id: 'prj-1' })
      mockPrisma.door.findFirst.mockResolvedValue({ id: 'door-1', code: 'D-01', projectId: 'prj-1' })
      mockPrisma.qcTicket.create.mockResolvedValue({ id: 'qc-ticket-1' })
      mockPrisma.task.findMany.mockResolvedValue([{ id: 'task-site-1' }])

      const dto: SubmitSiteQcDto = {
        doorId: 'door-1',
        isPassed: false,
        checkItems: { nivo: false },
        evidenceImages: mockEvidenceImages,
        failReason: 'Nivo lệch 10mm, keo hở cạnh',
      }

      const result = await service.submitSiteQc('prj-1', dto, 'qc-user-1')

      expect(mockPrisma.task.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'task-site-1' },
          data: expect.objectContaining({
            status: TaskStatus.REWORK,
          }),
        }),
      )
      expect(result.isPassed).toBe(false)
    })
  })
})
