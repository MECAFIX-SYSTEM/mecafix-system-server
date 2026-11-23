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
        key: 'projects/project-1/qc/customer-confirmation/surveyor.jpg',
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
      assignedToId: 'surveyor-1',
    })
    txProject.findUnique.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.QUOTED,
      assignedToId: 'surveyor-1',
      customerConfirmationPendingEvidenceKeys: [],
    })
    txProject.updateMany.mockResolvedValue({ count: 1 })
  })

  it('allows the assigned surveyor to upload while the project is quoted', async () => {
    await expect(
      service.getCustomerConfirmationUploadProject('project-1', 'surveyor-1', UserRole.SURVEYOR),
    ).resolves.toEqual(expect.objectContaining({ id: 'project-1', status: ProjectStatus.QUOTED }))
  })

  it('rejects a surveyor who is not assigned to the project', async () => {
    await expect(
      service.getCustomerConfirmationUploadProject('project-1', 'other-surveyor', UserRole.SURVEYOR),
    ).rejects.toBeInstanceOf(ForbiddenException)
  })

  it('keeps the quoted status requirement for evidence uploads', async () => {
    project.findUnique.mockResolvedValue({
      id: 'project-1',
      status: ProjectStatus.SURVEYING,
      assignedToId: 'surveyor-1',
    })

    await expect(
      service.getCustomerConfirmationUploadProject('project-1', 'owner-1', UserRole.SHOP_OWNER),
    ).rejects.toBeInstanceOf(BadRequestException)
  })

  it('saves an uploaded surveyor photo to the project pending evidence list', async () => {
    const file = { buffer: Buffer.from('image'), mimetype: 'image/jpeg', size: 5 }

    await service.uploadCustomerConfirmationEvidence('project-1', file, 'surveyor-1', UserRole.SURVEYOR)

    expect(evidenceStorage.upload).toHaveBeenCalledWith('project-1', 'customer-confirmation', file, 'surveyor-1')
    expect(txProject.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'project-1', status: ProjectStatus.QUOTED, assignedToId: 'surveyor-1' },
        data: {
          customerConfirmationPendingEvidenceKeys: ['projects/project-1/qc/customer-confirmation/surveyor.jpg'],
        },
      }),
    )
  })
})
