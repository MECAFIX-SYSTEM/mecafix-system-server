import { BadRequestException } from '@nestjs/common'
import { ProjectStatus, TaskStatus, TaskType } from '@prisma/client'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { QcEvidenceStorageService } from '../../qc/qc-evidence-storage.service'
import { ProjectsService } from '../projects.service'

describe('ProjectsService additional door survey', () => {
  const project = {
    findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    updateMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  }
  const task = {
    create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue([]),
  }
  const auditLog = {
    create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  }
  const tx = { project, task, auditLog }
  const prisma = {
    user: {
      findFirst: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
  }
  const service = new ProjectsService(prisma as unknown as PrismaService, {} as QcEvidenceStorageService)

  beforeEach(() => {
    jest.clearAllMocks()
    prisma.user.findFirst.mockResolvedValue({ id: 'surveyor-1' })
    project.findUnique.mockResolvedValue({
      id: 'project-1',
      code: 'PRJ-001',
      status: ProjectStatus.QUOTED,
      assignedToId: 'old-surveyor',
    })
    task.create.mockResolvedValue({ id: 'task-1', status: TaskStatus.TODO, taskType: TaskType.SURVEY })
    project.updateMany.mockResolvedValue({ count: 1 })
    auditLog.create.mockResolvedValue({ id: 'audit-1' })
  })

  it('creates a new survey task and returns the project to surveying', async () => {
    const result = await service.requestAdditionalDoorSurvey(
      'project-1',
      { surveyorId: 'surveyor-1', durationHours: 2 },
      'owner-1',
    )

    expect(task.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          projectId: 'project-1',
          assignedToId: 'surveyor-1',
          taskType: TaskType.SURVEY,
          status: TaskStatus.TODO,
        }),
      }),
    )
    expect(project.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'project-1', status: ProjectStatus.QUOTED },
        data: expect.objectContaining({
          assignedToId: 'surveyor-1',
          status: ProjectStatus.SURVEYING,
        }),
      }),
    )
    expect(result).toEqual(
      expect.objectContaining({ projectId: 'project-1', status: ProjectStatus.SURVEYING, workTask: expect.anything() }),
    )
  })

  it('only allows additional survey assignment when the project is quoted', async () => {
    project.findUnique.mockResolvedValueOnce({
      id: 'project-1',
      code: 'PRJ-001',
      status: ProjectStatus.SURVEYING,
      assignedToId: 'surveyor-1',
    })

    await expect(
      service.requestAdditionalDoorSurvey('project-1', { surveyorId: 'surveyor-1', durationMinutes: 60 }, 'owner-1'),
    ).rejects.toBeInstanceOf(BadRequestException)
    expect(task.create).not.toHaveBeenCalled()
  })

  it('requires an active surveyor account', async () => {
    prisma.user.findFirst.mockResolvedValueOnce(null)

    await expect(
      service.requestAdditionalDoorSurvey('project-1', { surveyorId: 'surveyor-1', durationMinutes: 60 }, 'owner-1'),
    ).rejects.toBeInstanceOf(BadRequestException)
    expect(project.findUnique).not.toHaveBeenCalled()
  })
})
