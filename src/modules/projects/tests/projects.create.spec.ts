/* eslint-disable @typescript-eslint/require-await */
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { QcEvidenceStorageService } from '../../qc/qc-evidence-storage.service'
import { ProjectsService } from '../projects.service'

describe('ProjectsService create', () => {
  const project = {
    findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  }
  const auditLog = {
    create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  }
  const service = new ProjectsService({ project, auditLog } as unknown as PrismaService, {} as QcEvidenceStorageService)

  const dto = {
    name: 'Công trình test',
    clientName: 'Khách hàng test',
    clientPhone: '0987654321',
    clientAddress: 'Địa chỉ test',
  }

  beforeEach(() => {
    jest.clearAllMocks()
    project.findUnique.mockResolvedValue(null)
    project.create.mockImplementation(async (...args: unknown[]) => {
      const { data } = args[0] as { data: Record<string, unknown> }
      return {
        id: 'project-1',
        ...data,
      }
    })
    auditLog.create.mockResolvedValue({})
  })

  it('generates a unique project code when no code is provided', async () => {
    const created = await service.create(dto, 'owner-1')

    expect(created).toEqual(expect.objectContaining({ code: expect.stringMatching(/^PRJ-\d{4}-[0-9A-F-]{36}$/) }))
    expect(project.findUnique).not.toHaveBeenCalled()
    expect(project.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ code: expect.any(String) }),
      }),
    )
  })

  it('keeps accepting an explicitly provided code', async () => {
    const created = await service.create({ ...dto, code: 'PRJ-LEGACY-001' }, 'owner-1')

    expect(created).toEqual(expect.objectContaining({ code: 'PRJ-LEGACY-001' }))
    expect(project.findUnique).toHaveBeenCalledWith({ where: { code: 'PRJ-LEGACY-001' } })
  })
})
