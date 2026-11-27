import { ConflictException, ForbiddenException } from '@nestjs/common'
import { TaskStatus, TaskType, UserRole } from '@prisma/client'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { QcEvidenceStorageService } from '../../qc/qc-evidence-storage.service'
import { ProjectsService } from '../projects.service'

describe('ProjectsService work task tracking', () => {
  const task = {
    findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    updateMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  }
  const evidenceStorage = {
    upload: jest.fn<(...args: unknown[]) => Promise<{ key: string; contentType: string; size: number }>>(),
  }
  const prisma = { task }
  const service = new ProjectsService(
    prisma as unknown as PrismaService,
    evidenceStorage as unknown as QcEvidenceStorageService,
  )
  const surveyPhoto = { buffer: Buffer.from('image'), mimetype: 'image/jpeg', size: 5 }

  beforeEach(() => {
    jest.clearAllMocks()
    task.findUnique.mockResolvedValue({
      id: 'task-1',
      assignedToId: 'worker-1',
      taskType: TaskType.SURVEY,
      status: TaskStatus.TODO,
      startedAt: null,
      progressImages: null,
      project: { id: 'project-1', status: 'SURVEYING' },
    })
    task.updateMany.mockResolvedValue({ count: 1 })
    evidenceStorage.upload.mockResolvedValue({
      key: 'projects/project-1/qc/survey/photo.jpg',
      contentType: 'image/jpeg',
      size: 5,
    })
  })

  it('starts the assigned survey task and atomically records its start time', async () => {
    task.findUnique
      .mockResolvedValueOnce({
        id: 'task-1',
        assignedToId: 'worker-1',
        taskType: TaskType.SURVEY,
        status: TaskStatus.TODO,
        startedAt: null,
        progressImages: null,
        project: { id: 'project-1', status: 'SURVEYING' },
      })
      .mockResolvedValueOnce({ id: 'task-1', status: TaskStatus.IN_PROGRESS })

    await service.startWorkTask('task-1', 'worker-1', UserRole.SURVEYOR, surveyPhoto)

    expect(task.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'task-1',
          assignedToId: 'worker-1',
          status: TaskStatus.TODO,
          startedAt: null,
        }),
        data: expect.objectContaining({
          status: TaskStatus.IN_PROGRESS,
          progressImages: ['projects/project-1/qc/survey/photo.jpg'],
        }),
      }),
    )
    expect(evidenceStorage.upload).toHaveBeenCalledWith('project-1', 'survey', surveyPhoto, 'worker-1')
  })

  it('requires an on-site photo before starting a survey task', async () => {
    await expect(service.startWorkTask('task-1', 'worker-1', UserRole.SURVEYOR)).rejects.toThrow(
      'Thợ đo phải gửi ảnh hiện trường',
    )
    expect(evidenceStorage.upload).not.toHaveBeenCalled()
    expect(task.updateMany).not.toHaveBeenCalled()
  })

  it('does not let another user start the task', async () => {
    await expect(service.startWorkTask('task-1', 'other-worker', UserRole.SURVEYOR)).rejects.toBeInstanceOf(
      ForbiddenException,
    )
    expect(task.updateMany).not.toHaveBeenCalled()
  })

  it('does not allow a task to start twice', async () => {
    task.findUnique.mockResolvedValue({
      id: 'task-1',
      assignedToId: 'worker-1',
      taskType: TaskType.SURVEY,
      status: TaskStatus.IN_PROGRESS,
      startedAt: new Date(),
      progressImages: null,
      project: { id: 'project-1', status: 'SURVEYING' },
    })

    await expect(service.startWorkTask('task-1', 'worker-1', UserRole.SURVEYOR)).rejects.toBeInstanceOf(
      ConflictException,
    )
    expect(task.updateMany).not.toHaveBeenCalled()
  })

  it('does not let a surveyor start a fabricator task', async () => {
    task.findUnique.mockResolvedValue({
      id: 'task-1',
      assignedToId: 'worker-1',
      taskType: TaskType.CUT_ALUMINUM,
      status: TaskStatus.TODO,
      startedAt: null,
      progressImages: null,
      project: { id: 'project-1', status: 'QUOTED' },
    })

    await expect(service.startWorkTask('task-1', 'worker-1', UserRole.SURVEYOR)).rejects.toBeInstanceOf(
      ForbiddenException,
    )
    expect(task.updateMany).not.toHaveBeenCalled()
  })

  it('requires a photo when fabricator starts a CUT_ALUMINUM task and uploads cutting evidence', async () => {
    task.findUnique.mockResolvedValueOnce({
      id: 'task-1',
      assignedToId: 'worker-1',
      taskType: TaskType.CUT_ALUMINUM,
      status: TaskStatus.TODO,
      startedAt: null,
      progressImages: null,
      project: { id: 'project-1', status: 'MANUFACTURING' },
    })

    await expect(service.startWorkTask('task-1', 'worker-1', UserRole.WORKSHOP_FABRICATOR)).rejects.toThrow(
      'Thợ cắt phải gửi ảnh minh chứng',
    )
    expect(evidenceStorage.upload).not.toHaveBeenCalled()

    task.findUnique
      .mockResolvedValueOnce({
        id: 'task-1',
        assignedToId: 'worker-1',
        taskType: TaskType.CUT_ALUMINUM,
        status: TaskStatus.TODO,
        startedAt: null,
        progressImages: null,
        project: { id: 'project-1', status: 'MANUFACTURING' },
      })
      .mockResolvedValueOnce({ id: 'task-1', status: TaskStatus.IN_PROGRESS })

    await service.startWorkTask('task-1', 'worker-1', UserRole.WORKSHOP_FABRICATOR, surveyPhoto)

    expect(evidenceStorage.upload).toHaveBeenCalledWith('project-1', 'cutting', surveyPhoto, 'worker-1')
    expect(task.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: TaskStatus.IN_PROGRESS,
          progressImages: ['projects/project-1/qc/survey/photo.jpg'],
        }),
      }),
    )
  })

  it('requires a photo when installer starts an ON_SITE_INSTALLATION task and uploads evidence', async () => {
    task.findUnique.mockResolvedValueOnce({
      id: 'task-2',
      assignedToId: 'installer-1',
      taskType: TaskType.ON_SITE_INSTALLATION,
      status: TaskStatus.TODO,
      startedAt: null,
      progressImages: null,
      project: { id: 'project-1', status: 'INSTALLING' },
    })

    await expect(service.startWorkTask('task-2', 'installer-1', UserRole.ON_SITE_INSTALLER)).rejects.toThrow(
      'Thợ lắp phải gửi ảnh hiện trường/minh chứng',
    )
    expect(evidenceStorage.upload).not.toHaveBeenCalled()

    task.findUnique
      .mockResolvedValueOnce({
        id: 'task-2',
        assignedToId: 'installer-1',
        taskType: TaskType.ON_SITE_INSTALLATION,
        status: TaskStatus.TODO,
        startedAt: null,
        progressImages: null,
        project: { id: 'project-1', status: 'INSTALLING' },
      })
      .mockResolvedValueOnce({ id: 'task-2', status: TaskStatus.IN_PROGRESS })

    await service.startWorkTask('task-2', 'installer-1', UserRole.ON_SITE_INSTALLER, surveyPhoto)

    expect(evidenceStorage.upload).toHaveBeenCalledWith('project-1', 'on-site-installation', surveyPhoto, 'installer-1')
    expect(task.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: TaskStatus.IN_PROGRESS,
          progressImages: ['projects/project-1/qc/survey/photo.jpg'],
        }),
      }),
    )
  })
})
