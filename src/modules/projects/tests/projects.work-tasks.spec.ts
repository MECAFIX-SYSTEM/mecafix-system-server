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
  const prisma = { task }
  const service = new ProjectsService(prisma as unknown as PrismaService, {} as QcEvidenceStorageService)

  beforeEach(() => {
    jest.clearAllMocks()
    task.findUnique.mockResolvedValue({
      id: 'task-1',
      assignedToId: 'worker-1',
      taskType: TaskType.SURVEY,
      status: TaskStatus.TODO,
      startedAt: null,
    })
    task.updateMany.mockResolvedValue({ count: 1 })
  })

  it('starts the assigned survey task and atomically records its start time', async () => {
    task.findUnique
      .mockResolvedValueOnce({
        id: 'task-1',
        assignedToId: 'worker-1',
        taskType: TaskType.SURVEY,
        status: TaskStatus.TODO,
        startedAt: null,
      })
      .mockResolvedValueOnce({ id: 'task-1', status: TaskStatus.IN_PROGRESS })

    await service.startWorkTask('task-1', 'worker-1', UserRole.SURVEYOR)

    expect(task.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'task-1',
          assignedToId: 'worker-1',
          status: TaskStatus.TODO,
          startedAt: null,
        }),
        data: expect.objectContaining({ status: TaskStatus.IN_PROGRESS }),
      }),
    )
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
    })

    await expect(service.startWorkTask('task-1', 'worker-1', UserRole.SURVEYOR)).rejects.toBeInstanceOf(
      ForbiddenException,
    )
    expect(task.updateMany).not.toHaveBeenCalled()
  })
})
