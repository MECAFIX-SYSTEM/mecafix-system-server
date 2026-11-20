import { BadRequestException, NotFoundException } from '@nestjs/common'
import { ProjectStatus, SurveyQcStatus } from '@prisma/client'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { QcEvidenceStorageService } from '../../qc/qc-evidence-storage.service'
import { ProjectsService } from '../projects.service'

const asyncMock = () => jest.fn<(...args: unknown[]) => Promise<unknown>>()

describe('ProjectsService.updateTotalPrice', () => {
  const tx = {
    project: {
      findUnique: asyncMock(),
      update: asyncMock(),
    },
    auditLog: {
      create: asyncMock(),
    },
  }
  const prisma = {
    $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
  }
  const evidenceStorage = {
    assertEvidenceKeys: jest.fn<(...args: unknown[]) => Promise<void>>().mockResolvedValue(undefined),
  }
  const service = new ProjectsService(
    prisma as unknown as PrismaService,
    evidenceStorage as unknown as QcEvidenceStorageService,
  )

  const mockApprovedDoor = {
    rawWidth: 1360,
    rawHeight: 1700,
    componentMeasurements: [],
    quantity: 1,
    surveyQcStatus: SurveyQcStatus.APPROVED,
    variantRule: null,
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('successfully updates total price using totalPrice field', async () => {
    tx.project.findUnique.mockResolvedValue({
      id: 'prj-1',
      status: ProjectStatus.QUOTED,
      unitPricePerM2: 2500000,
      totalQuoted: 5780000,
      totalAreaM2: 2.312,
      doors: [mockApprovedDoor],
    })
    tx.project.update.mockResolvedValue({
      id: 'prj-1',
      code: 'PRJ-2026-001',
      status: ProjectStatus.QUOTED,
      unitPricePerM2: 2465398,
      totalAreaM2: 2.312,
      totalQuoted: 5700000,
    })
    tx.auditLog.create.mockResolvedValue({ id: 'audit-1' })

    const result = await service.updateTotalPrice('prj-1', { totalPrice: 5700000 }, 'user-owner')

    expect(result.message).toBe('Đã cập nhật tổng giá tiền báo giá cho dự án')
    expect(result.project.totalQuoted).toBe(5700000)
    expect(result.project.unitPricePerM2).toBe(2465398)
    expect(tx.project.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'prj-1' },
        data: expect.objectContaining({
          unitPricePerM2: expect.anything(),
          totalAreaM2: expect.anything(),
          totalQuoted: expect.anything(),
        }),
      }),
    )
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'user-owner',
        action: 'UPDATE_PROJECT_TOTAL_PRICE',
        targetEntity: 'Project',
        targetId: 'prj-1',
      }),
    })
  })

  it('successfully updates total price using totalQuoted alias field', async () => {
    tx.project.findUnique.mockResolvedValue({
      id: 'prj-1',
      status: ProjectStatus.QUOTED,
      unitPricePerM2: 2500000,
      totalQuoted: 5780000,
      totalAreaM2: 2.312,
      doors: [mockApprovedDoor],
    })
    tx.project.update.mockResolvedValue({
      id: 'prj-1',
      code: 'PRJ-2026-001',
      status: ProjectStatus.QUOTED,
      unitPricePerM2: 2500000,
      totalAreaM2: 2.312,
      totalQuoted: 5500000,
    })
    tx.auditLog.create.mockResolvedValue({ id: 'audit-2' })

    const result = await service.updateTotalPrice('prj-1', { totalQuoted: 5500000 }, 'user-owner')

    expect(result.project.totalQuoted).toBe(5500000)
  })

  it('throws BadRequestException when neither totalPrice nor totalQuoted is provided or <= 0', async () => {
    await expect(service.updateTotalPrice('prj-1', {}, 'user-owner')).rejects.toThrow(BadRequestException)
    await expect(service.updateTotalPrice('prj-1', { totalPrice: 0 }, 'user-owner')).rejects.toThrow(
      BadRequestException,
    )
    await expect(service.updateTotalPrice('prj-1', { totalPrice: -1000 }, 'user-owner')).rejects.toThrow(
      BadRequestException,
    )
  })

  it('throws NotFoundException when project is not found', async () => {
    tx.project.findUnique.mockResolvedValue(null)

    await expect(service.updateTotalPrice('prj-not-found', { totalPrice: 5000000 }, 'user-owner')).rejects.toThrow(
      NotFoundException,
    )
  })

  it('throws BadRequestException when project is not in QUOTED status', async () => {
    tx.project.findUnique.mockResolvedValue({
      id: 'prj-1',
      status: ProjectStatus.SURVEYING,
      doors: [mockApprovedDoor],
    })

    await expect(service.updateTotalPrice('prj-1', { totalPrice: 5000000 }, 'user-owner')).rejects.toThrow(
      BadRequestException,
    )
  })

  it('throws BadRequestException when there are unapproved doors', async () => {
    tx.project.findUnique.mockResolvedValue({
      id: 'prj-1',
      status: ProjectStatus.QUOTED,
      doors: [{ ...mockApprovedDoor, surveyQcStatus: SurveyQcStatus.PENDING }],
    })

    await expect(service.updateTotalPrice('prj-1', { totalPrice: 5000000 }, 'user-owner')).rejects.toThrow(
      BadRequestException,
    )
  })
})
