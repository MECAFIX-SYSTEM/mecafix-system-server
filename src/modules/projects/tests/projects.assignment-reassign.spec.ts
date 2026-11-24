import { ProjectStatus, TaskStatus, TaskType, UserRole } from '@prisma/client'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { QcEvidenceStorageService } from '../../qc/qc-evidence-storage.service'
import { ProjectsService } from '../projects.service'

describe('ProjectsService task reassignment', () => {
  const project = {
    findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    update: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  }
  const door = { count: jest.fn<(...args: unknown[]) => Promise<unknown>>() }
  const user = { findFirst: jest.fn<(...args: unknown[]) => Promise<unknown>>() }
  const task = {
    findFirst: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    updateMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    findUniqueOrThrow: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue([]),
  }
  const auditLog = { create: jest.fn<(...args: unknown[]) => Promise<unknown>>() }
  const tx = { project, door, user, task, auditLog }
  const prisma = {
    $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
  }
  const service = new ProjectsService(prisma as unknown as PrismaService, {} as QcEvidenceStorageService)

  beforeEach(() => {
    jest.clearAllMocks()
    project.findUnique.mockResolvedValue({
      id: 'project-1',
      code: 'PRJ-001',
      status: ProjectStatus.MANUFACTURING,
    })
    project.update.mockResolvedValue({
      id: 'project-1',
      code: 'PRJ-001',
      status: ProjectStatus.MANUFACTURING,
    })
    door.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0)
    user.findFirst.mockResolvedValue({
      id: 'fabricator-new',
      fullName: 'Thợ cắt mới',
      phone: '0900000000',
      role: UserRole.WORKSHOP_FABRICATOR,
    })
    task.findFirst.mockResolvedValue({
      id: 'task-1',
      projectId: 'project-1',
      taskType: TaskType.CUT_ALUMINUM,
      assignedToId: 'fabricator-old',
      status: TaskStatus.REWORK,
      startedAt: new Date('2026-11-01T10:00:00Z'),
      dueAt: new Date('2026-11-01T12:00:00Z'),
      reworkCount: 1,
      reworkReason: 'Cần kiểm tra lại cây nhôm',
    })
    task.updateMany.mockResolvedValue({ count: 1 })
    task.findUniqueOrThrow.mockResolvedValue({
      id: 'task-1',
      assignedToId: 'fabricator-new',
      status: TaskStatus.REWORK,
      reworkCount: 1,
      reworkReason: 'Cần kiểm tra lại cây nhôm',
    })
    task.create.mockResolvedValue({})
    auditLog.create.mockResolvedValue({})
  })

  it('updates the existing REWORK task and preserves its history instead of creating a replacement', async () => {
    const result = await service.assignFabricator(
      'project-1',
      { fabricatorId: 'fabricator-new', durationHours: 4 },
      'owner-1',
    )

    expect(task.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'task-1',
          assignedToId: 'fabricator-old',
          status: TaskStatus.REWORK,
        }),
        data: expect.objectContaining({
          assignedToId: 'fabricator-new',
          dueAt: expect.any(Date),
          overdueNotifiedAt: null,
        }),
      }),
    )
    expect(task.create).not.toHaveBeenCalled()
    expect(result.workTask).toEqual(
      expect.objectContaining({
        id: 'task-1',
        status: TaskStatus.REWORK,
        reworkCount: 1,
        reworkReason: 'Cần kiểm tra lại cây nhôm',
      }),
    )
    expect(auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'REASSIGN_WORK_TASK',
          targetId: 'task-1',
          metaData: expect.objectContaining({
            previousAssignedToId: 'fabricator-old',
            assignedToId: 'fabricator-new',
            status: TaskStatus.REWORK,
          }),
        }),
      }),
    )
  })
})
