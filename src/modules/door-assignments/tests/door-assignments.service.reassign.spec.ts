/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import { ProjectStatus, QcItemStatus, TaskStatus, TaskType } from '@prisma/client'
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { DoorAssignmentsService } from '../door-assignments.service'

describe('DoorAssignmentsService reassignment', () => {
  const project = {
    findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    update: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  }
  const door = { findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>() }
  const user = { findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>() }
  const task = {
    findFirst: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    updateMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    findUniqueOrThrow: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  }
  const auditLog = { create: jest.fn<(...args: unknown[]) => Promise<unknown>>() }
  const tx = { project, door, user, task, auditLog }
  const prisma = {
    ...tx,
    $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
  }
  const service = new DoorAssignmentsService(prisma as unknown as PrismaService)

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers().setSystemTime(new Date('2026-11-02T10:00:00.000Z'))
    project.findUnique.mockResolvedValue({
      id: 'project-1',
      code: 'PRJ-001',
      status: ProjectStatus.INSTALLING,
      createdAt: new Date('2026-11-01T00:00:00Z'),
      surveyScheduledAt: new Date('2026-11-01T02:00:00Z'),
      installScheduledAt: new Date('2026-11-02T08:00:00Z'),
      expectedDeliveryAt: new Date('2026-11-05T18:00:00Z'),
    })
    project.update.mockResolvedValue({})
    door.findMany.mockResolvedValue([
      {
        id: 'door-1',
        code: 'D01',
        frameQcStatus: QcItemStatus.PASSED,
        siteQcStatus: QcItemStatus.PENDING,
      },
    ])
    user.findMany.mockResolvedValue([{ id: 'installer-new', fullName: 'Thợ mới' }])
    const existingTask = {
      id: 'task-1',
      projectId: 'project-1',
      doorId: 'door-1',
      taskType: TaskType.ON_SITE_INSTALLATION,
      assignedToId: 'installer-old',
      assignedTo: { id: 'installer-old', fullName: 'Thợ cũ' },
      status: TaskStatus.REWORK,
      startedAt: new Date('2026-11-01T10:00:00Z'),
      dueAt: new Date('2026-11-01T12:00:00Z'),
      reworkCount: 1,
      reworkReason: 'Cần chỉnh lại khung',
    }
    task.findFirst.mockResolvedValue(existingTask)
    task.updateMany.mockResolvedValue({ count: 1 })
    task.findUniqueOrThrow.mockResolvedValue({
      id: 'task-1',
      assignedToId: 'installer-new',
      status: TaskStatus.REWORK,
      reworkCount: 1,
      reworkReason: 'Cần chỉnh lại khung',
    })
    task.findMany.mockImplementation((args?: any) => {
      if (args?.where?.doorId) {
        return Promise.resolve([existingTask])
      }
      return Promise.resolve([{ assignedToId: 'installer-new' }])
    })
    task.create.mockResolvedValue({})
    auditLog.create.mockResolvedValue({})
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('updates the existing REWORK task and preserves its status and rework details', async () => {
    const result = await service.assign(
      'project-1',
      'SITE',
      {
        assignments: [{ doorId: 'door-1', installerId: 'installer-new', durationHours: 4 }],
      },
      'owner-1',
    )

    expect(task.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'task-1',
          assignedToId: 'installer-old',
          status: TaskStatus.REWORK,
        }),
        data: expect.objectContaining({
          assignedToId: 'installer-new',
          dueAt: expect.any(Date),
          overdueNotifiedAt: null,
        }),
      }),
    )
    expect(task.create).not.toHaveBeenCalled()
    expect(result.tasks).toEqual([
      expect.objectContaining({
        id: 'task-1',
        status: TaskStatus.REWORK,
        reworkCount: 1,
        reworkReason: 'Cần chỉnh lại khung',
      }),
    ])
    expect(auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'REASSIGN_DOOR_WORK_TASK',
          targetId: 'task-1',
          metaData: expect.objectContaining({
            previousAssignedToId: 'installer-old',
            assignedToId: 'installer-new',
            status: TaskStatus.REWORK,
          }),
        }),
      }),
    )
  })

  it('calculates the due date from hours and additional minutes', async () => {
    const assignedAt = new Date('2026-11-02T10:00:00.000Z')
    jest.useFakeTimers().setSystemTime(assignedAt)

    try {
      await service.assign(
        'project-1',
        'SITE',
        {
          assignments: [{ doorId: 'door-1', installerId: 'installer-new', durationHours: 1, durationMinutes: 30 }],
        },
        'owner-1',
      )

      expect(task.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            assignedAt,
            dueAt: new Date('2026-11-02T11:30:00.000Z'),
          }),
        }),
      )
    } finally {
      jest.useRealTimers()
    }
  })
})
