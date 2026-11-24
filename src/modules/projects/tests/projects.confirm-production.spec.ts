/* eslint-disable @typescript-eslint/no-unsafe-argument */
import { BadRequestException } from '@nestjs/common'
import { ProjectStatus } from '@prisma/client'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { ConfirmDepositDto } from '../dto/confirm-deposit.dto'
import { ProjectsService } from '../projects.service'
import { QcEvidenceCategory } from '../../qc/dto/qc-evidence-category.enum'
import { QcEvidenceStorageService } from '../../qc/qc-evidence-storage.service'

const mockAsync = () => jest.fn<(...args: unknown[]) => Promise<unknown>>()

describe('ProjectsService customer production confirmation', () => {
  const tx = {
    door: { count: mockAsync() },
    project: {
      updateMany: mockAsync(),
      findUniqueOrThrow: mockAsync(),
    },
    auditLog: { create: mockAsync() },
  }
  const prisma = {
    door: tx.door,
    project: { findUnique: mockAsync() },
    $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
  }
  const evidenceStorage = {
    assertEvidenceKeys: jest.fn<(...args: unknown[]) => Promise<void>>().mockResolvedValue(undefined),
    createDownloadUrl: jest.fn<(...args: unknown[]) => Promise<string>>().mockResolvedValue('signed-url'),
    upload: jest
      .fn<(...args: unknown[]) => Promise<{ key: string; contentType: string; size: number }>>()
      .mockResolvedValue({
        key: 'projects/project-1/qc/customer-confirmation/owner-upload.jpg',
        contentType: 'image/jpeg',
        size: 100,
      }),
  }
  const cutListService = {
    saveProductionCutList: jest.fn<(...args: unknown[]) => Promise<void>>().mockResolvedValue(undefined),
  }
  const productionAssignment = {
    buildConfirmationData: jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue({
      projectData: {},
      evaluation: { isUrgent: false },
    }),
    runSafely: jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue({ success: true }),
  }
  const service = new ProjectsService(
    prisma as unknown as PrismaService,
    evidenceStorage as unknown as QcEvidenceStorageService,
    undefined,
    undefined,
    cutListService as any,
    productionAssignment as any,
  )

  beforeEach(() => {
    jest.clearAllMocks()
    prisma.project.findUnique.mockResolvedValue({
      id: 'project-1',
      code: 'PRJ-001',
      status: ProjectStatus.QUOTED,
      totalQuoted: 5_000_000,
      clientName: 'Customer',
      clientPhone: '0900000000',
      clientAddress: 'Address',
      depositPaid: 1_000_000,
      productionConfirmedAt: new Date('2026-11-20T08:00:00Z'),
      productionConfirmedById: 'owner-1',
      customerConfirmationEvidenceKeys: ['projects/project-1/qc/customer-confirmation/1.jpg'],
      customerConfirmationPendingEvidenceKeys: [],
      customerConfirmationPendingDepositPaid: null,
      expectedDeliveryAt: new Date('2026-12-01T08:00:00Z'),
    })
    tx.door.count.mockImplementation((args?: { where?: Record<string, unknown> }) =>
      Promise.resolve(args?.where?.surveyQcStatus ? 0 : 1),
    )
    tx.project.updateMany.mockResolvedValue({ count: 1 })
    tx.project.findUniqueOrThrow.mockResolvedValue({ id: 'project-1', status: ProjectStatus.MANUFACTURING })
    tx.auditLog.create.mockResolvedValue({ id: 'audit-1' })
  })

  it('records deposit and evidence before transitioning a quoted project', async () => {
    const dto: ConfirmDepositDto = {
      depositPaid: 1_000_000,
      evidenceKeys: ['projects/project-1/qc/customer-confirmation/1.jpg'],
    }

    const result = await service.confirmProduction('project-1', dto, 'owner-1')

    expect(evidenceStorage.assertEvidenceKeys).toHaveBeenCalledWith(
      'project-1',
      QcEvidenceCategory.CUSTOMER_CONFIRMATION,
      dto.evidenceKeys,
    )
    expect(tx.project.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'project-1', status: ProjectStatus.QUOTED }),
        data: expect.objectContaining({
          status: ProjectStatus.MANUFACTURING,
          depositPaid: expect.anything(),
          customerConfirmationEvidenceKeys: dto.evidenceKeys,
        }),
      }),
    )
    expect(result).toEqual(expect.objectContaining({ id: 'project-1', status: ProjectStatus.MANUFACTURING }))
  })

  it('uploads owner files and combines their keys with preuploaded QC evidence', async () => {
    const qcEvidenceKey = 'projects/project-1/qc/customer-confirmation/qc.jpg'
    const ownerPhoto = { buffer: Buffer.from('image'), mimetype: 'image/jpeg', size: 5 }

    await service.confirmProduction('project-1', { depositPaid: 1_000_000, evidenceKeys: [qcEvidenceKey] }, 'owner-1', [
      ownerPhoto,
    ])

    const expectedKeys = [qcEvidenceKey, 'projects/project-1/qc/customer-confirmation/owner-upload.jpg']
    expect(evidenceStorage.upload).toHaveBeenCalledWith(
      'project-1',
      QcEvidenceCategory.CUSTOMER_CONFIRMATION,
      ownerPhoto,
      'owner-1',
    )
    expect(evidenceStorage.assertEvidenceKeys).toHaveBeenCalledWith(
      'project-1',
      QcEvidenceCategory.CUSTOMER_CONFIRMATION,
      expectedKeys,
    )
    expect(tx.project.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ customerConfirmationEvidenceKeys: expectedKeys }),
      }),
    )
  })

  it('uses the pending QC deposit and evidence when the owner confirms, then clears both', async () => {
    const pendingKey = 'projects/project-1/qc/customer-confirmation/qc-pending.jpg'
    prisma.project.findUnique.mockResolvedValueOnce({
      id: 'project-1',
      code: 'PRJ-001',
      status: ProjectStatus.QUOTED,
      totalQuoted: 5_000_000,
      expectedDeliveryAt: new Date('2026-12-01T08:00:00Z'),
      customerConfirmationPendingEvidenceKeys: [pendingKey],
      customerConfirmationPendingDepositPaid: 1_000_000,
    })

    await service.confirmProduction('project-1', {}, 'owner-1')

    expect(evidenceStorage.assertEvidenceKeys).toHaveBeenCalledWith(
      'project-1',
      QcEvidenceCategory.CUSTOMER_CONFIRMATION,
      [pendingKey],
    )
    expect(tx.project.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          customerConfirmationEvidenceKeys: [pendingKey],
          customerConfirmationPendingEvidenceKeys: [],
          customerConfirmationPendingDepositPaid: null,
        }),
      }),
    )
  })

  it('rejects confirmation unless the project is quoted', async () => {
    prisma.project.findUnique.mockResolvedValueOnce({
      id: 'project-1',
      code: 'PRJ-001',
      status: ProjectStatus.SURVEYING,
      totalQuoted: 0,
    })

    await expect(
      service.confirmProduction('project-1', { depositPaid: 100, evidenceKeys: ['key'] }, 'owner-1'),
    ).rejects.toBeInstanceOf(BadRequestException)
    expect(evidenceStorage.assertEvidenceKeys).not.toHaveBeenCalled()
  })

  it('requires a positive deposit and at least one evidence key', async () => {
    await expect(
      service.confirmProduction('project-1', { depositPaid: 0, evidenceKeys: [] }, 'owner-1'),
    ).rejects.toBeInstanceOf(BadRequestException)
    expect(prisma.project.findUnique).not.toHaveBeenCalled()
  })

  it('requires evidence either from prior uploads or files attached by the owner', async () => {
    await expect(service.confirmProduction('project-1', { depositPaid: 100 }, 'owner-1')).rejects.toBeInstanceOf(
      BadRequestException,
    )
    expect(tx.project.updateMany).not.toHaveBeenCalled()
  })

  it('returns customer confirmation details and expiring evidence URLs', async () => {
    prisma.project.findUnique.mockResolvedValueOnce({
      id: 'project-1',
      code: 'PRJ-001',
      name: 'Project',
      status: ProjectStatus.QUOTED,
      clientName: 'Customer',
      clientPhone: '0900000000',
      clientAddress: 'Address',
      totalQuoted: 5_000_000,
      depositPaid: 1_000_000,
      customerConfirmationPendingDepositPaid: 750_000,
      productionConfirmedAt: new Date('2026-11-20T08:00:00Z'),
      productionConfirmedById: 'owner-1',
      customerConfirmationEvidenceKeys: ['projects/project-1/qc/customer-confirmation/1.jpg'],
      customerConfirmationPendingEvidenceKeys: [],
    })
    const result = await service.getCustomerConfirmation('project-1')

    expect(evidenceStorage.createDownloadUrl).toHaveBeenCalledWith(
      'project-1',
      'projects/project-1/qc/customer-confirmation/1.jpg',
    )
    expect(result).toEqual(
      expect.objectContaining({
        customer: { name: 'Customer', phone: '0900000000', address: 'Address' },
        depositPaid: 1_000_000,
        pendingDepositPaid: 750_000,
        evidence: [
          {
            key: 'projects/project-1/qc/customer-confirmation/1.jpg',
            url: 'signed-url',
            expiresInSeconds: 300,
          },
        ],
      }),
    )
  })
})
