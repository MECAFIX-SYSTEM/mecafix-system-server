import { BadRequestException } from '@nestjs/common'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { User, UserRole } from '@prisma/client'
import { ProjectsService } from '../../projects/projects.service'
import { QcEvidenceCategory } from '../dto/qc-evidence-category.enum'
import { QcEvidenceFile, QcEvidenceStorageService } from '../qc-evidence-storage.service'
import { QcController } from '../qc.controller'

describe('QcController (Module QC)', () => {
  let controller: QcController
  const mockProjectsService = {
    getQcEvidenceUploadProject: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    ensureProjectExists: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  }
  const mockEvidenceStorage = {
    upload: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    createDownloadUrl: jest.fn<(...args: unknown[]) => Promise<string>>(),
  }

  const mockUser: User = {
    id: 'user-1',
    phone: '0900000000',
    passwordHash: 'hash',
    fullName: 'QC Inspector',
    role: UserRole.QC_INSPECTOR,
    isActive: true,
    createdAt: new Date(),
  }

  const mockFile: QcEvidenceFile = {
    buffer: Buffer.from('fake-image-bytes'),
    mimetype: 'image/jpeg',
    size: 100,
  }

  beforeEach(() => {
    jest.clearAllMocks()
    controller = new QcController(
      mockProjectsService as unknown as ProjectsService,
      mockEvidenceStorage as unknown as QcEvidenceStorageService,
    )
  })

  describe('upload', () => {
    it('throws BadRequestException if file is missing', async () => {
      await expect(
        controller.upload(
          undefined,
          { projectId: 'project-1', category: QcEvidenceCategory.ON_SITE_INSTALLATION },
          {},
          mockUser,
        ),
      ).rejects.toThrow(BadRequestException)
    })

    it('throws BadRequestException if projectId is missing', async () => {
      await expect(
        controller.upload(mockFile, { projectId: '', category: QcEvidenceCategory.ON_SITE_INSTALLATION }, {}, mockUser),
      ).rejects.toThrow(BadRequestException)
    })

    it('successfully uploads evidence and returns storage result', async () => {
      mockProjectsService.getQcEvidenceUploadProject.mockResolvedValue({ id: 'project-1' })
      mockEvidenceStorage.upload.mockResolvedValue({
        key: 'projects/project-1/qc/on-site-installation/test.jpg',
        contentType: 'image/jpeg',
        size: 100,
      })

      const result = await controller.upload(
        mockFile,
        { projectId: 'project-1', category: QcEvidenceCategory.ON_SITE_INSTALLATION },
        {},
        mockUser,
      )

      expect(mockProjectsService.getQcEvidenceUploadProject).toHaveBeenCalledWith(
        'project-1',
        QcEvidenceCategory.ON_SITE_INSTALLATION,
      )
      expect(mockEvidenceStorage.upload).toHaveBeenCalledWith(
        'project-1',
        QcEvidenceCategory.ON_SITE_INSTALLATION,
        mockFile,
        mockUser.id,
      )
      expect(result).toEqual({
        key: 'projects/project-1/qc/on-site-installation/test.jpg',
        contentType: 'image/jpeg',
        size: 100,
      })
    })

    it('accepts projectId and category from query params when body is partial', async () => {
      mockProjectsService.getQcEvidenceUploadProject.mockResolvedValue({ id: 'project-1' })
      mockEvidenceStorage.upload.mockResolvedValue({
        key: 'projects/project-1/qc/on-site-installation/test.jpg',
        contentType: 'image/jpeg',
        size: 100,
      })

      const result = await controller.upload(
        mockFile,
        {} as unknown as { projectId: string; category: QcEvidenceCategory },
        { projectId: 'project-1', category: QcEvidenceCategory.ON_SITE_INSTALLATION },
        mockUser,
      )

      expect(mockProjectsService.getQcEvidenceUploadProject).toHaveBeenCalledWith(
        'project-1',
        QcEvidenceCategory.ON_SITE_INSTALLATION,
      )
      expect(result).toHaveProperty('key')
    })
  })

  describe('getUrl', () => {
    it('returns presigned download url with 300s expiration', async () => {
      mockProjectsService.ensureProjectExists.mockResolvedValue(undefined)
      mockEvidenceStorage.createDownloadUrl.mockResolvedValue('https://b2.storage/signed-url')

      const result = await controller.getUrl({
        projectId: 'project-1',
        key: 'projects/project-1/qc/on-site-installation/test.jpg',
      })

      expect(mockProjectsService.ensureProjectExists).toHaveBeenCalledWith('project-1')
      expect(mockEvidenceStorage.createDownloadUrl).toHaveBeenCalledWith(
        'project-1',
        'projects/project-1/qc/on-site-installation/test.jpg',
      )
      expect(result).toEqual({
        url: 'https://b2.storage/signed-url',
        expiresInSeconds: 300,
      })
    })
  })
})
