import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { ProjectStatus, UserRole } from '@prisma/client'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { QcEvidenceStorageService } from '../../qc/qc-evidence-storage.service'
import { ProjectsService } from '../projects.service'

describe('ProjectsService customer confirmation evidence upload', () => {
  const project = {
    findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  }
  const txProject = {
    findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    updateMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  }
  const prisma = {
    project,
    $transaction: jest.fn(async (callback: (tx: { project: typeof txProject }) => Promise<unknown>) =>
      callback({ project: txProject }),
    ),
  }
  const evidenceStorage = {
    upload: jest
      .fn<(...args: unknown[]) => Promise<{ key: string; contentType: string; size: number }>>()
      .mockResolvedValue({
        key: 'projects/project-1/qc/customer-confirmation/qc.jpg',
        contentType: 'image/jpeg',
        size: 20,
      }),
  }
  const service = new ProjectsService(
    prisma as unknown as PrismaService,
    evidenceStorage as unknown as QcEvidenceStorageService,
  )

  beforeEach(() => {
    jest.clearAllMocks()
    project.findUnique.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.QUOTED,
    })
    txProject.findUnique.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.QUOTED,
      customerConfirmationPendingEvidenceKeys: [],
    })
    txProject.updateMany.mockResolvedValue({ count: 1 })
  })

  it('allows QC to upload while the project is quoted', async () => {
    await expect(service.getCustomerConfirmationUploadProject('project-1', UserRole.QC_INSPECTOR)).resolves.toEqual(
      expect.objectContaining({ id: 'project-1', status: ProjectStatus.QUOTED }),
    )
  })

  it('does not allow a surveyor to upload customer confirmation evidence', async () => {
    await expect(service.getCustomerConfirmationUploadProject('project-1', UserRole.SURVEYOR)).rejects.toBeInstanceOf(
      ForbiddenException,
    )
  })

  it('keeps the quoted status requirement for evidence uploads', async () => {
    project.findUnique.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.SURVEYING,
    })

    await expect(service.getCustomerConfirmationUploadProject('project-1', UserRole.SHOP_OWNER)).rejects.toBeInstanceOf(
      BadRequestException,
    )
  })

  it('saves the QC photo and deposit amount for the owner to confirm', async () => {
    const file = { buffer: Buffer.from('image'), mimetype: 'image/jpeg', size: 5 }

    await service.uploadCustomerConfirmationEvidence(
      'project-1',
      file,
      { depositPaid: 750_000 },
      'qc-1',
      UserRole.QC_INSPECTOR,
    )

    expect(evidenceStorage.upload).toHaveBeenCalledWith('project-1', 'customer-confirmation', file, 'qc-1')
    expect(txProject.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'project-1', status: ProjectStatus.QUOTED },
        data: {
          customerConfirmationPendingEvidenceKeys: ['projects/project-1/qc/customer-confirmation/qc.jpg'],
          customerConfirmationPendingDepositPaid: expect.anything(),
        },
      }),
    )
  })

  it('rejects a non-positive deposit amount', async () => {
    const file = { buffer: Buffer.from('image'), mimetype: 'image/jpeg', size: 5 }
    await expect(
      service.uploadCustomerConfirmationEvidence('project-1', file, { depositPaid: 0 }, 'qc-1', UserRole.QC_INSPECTOR),
    ).rejects.toBeInstanceOf(BadRequestException)
    expect(evidenceStorage.upload).not.toHaveBeenCalled()
  })
})
