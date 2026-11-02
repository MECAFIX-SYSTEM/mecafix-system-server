import { ProjectStatus, QcItemStatus, QcStage, TaskType } from '@prisma/client'
import { describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { ProjectsService } from '../projects.service'
import { QcEvidenceStorageService } from '../../qc/qc-evidence-storage.service'

const mockAsync = () => jest.fn<(...args: unknown[]) => Promise<unknown>>()

describe('ProjectsService frame QC status', () => {
  const project = { findUnique: mockAsync() }
  const door = { findMany: mockAsync() }
  const doorCutItem = { findMany: mockAsync() }
  const qcTicket = { findMany: mockAsync() }
  const task = { findMany: mockAsync() }
  const prisma = { project, door, doorCutItem, qcTicket, task }
  const service = new ProjectsService(prisma as unknown as PrismaService, {} as QcEvidenceStorageService)

  it('returns QC tickets and evidence on each door', async () => {
    project.findUnique.mockResolvedValue({
      id: 'project-1',
      code: 'PRJ-001',
      status: ProjectStatus.MANUFACTURING,
    })
    door.findMany.mockResolvedValue([
      {
        id: 'door-1',
        code: 'D01',
        doorType: 'CASEMENT_DOOR',
        frameQcStatus: QcItemStatus.REJECTED,
        frameQcCheckedAt: new Date('2026-11-02T10:00:00Z'),
        frameQcFailReason: 'Góc ghép chưa kín',
      },
    ])
    doorCutItem.findMany.mockResolvedValue([{ doorId: 'door-1', isAssembled: true }])
    task.findMany.mockResolvedValue([])
    qcTicket.findMany.mockResolvedValue([
      {
        id: 'ticket-1',
        projectId: 'project-1',
        doorId: 'door-1',
        stage: QcStage.FRAME_INSTALLATION_INSPECTION,
        isPassed: false,
        failReason: 'Góc ghép chưa kín',
        checkItems: { cornerSeamOk: false },
        evidenceImages: ['frame-evidence-1'],
        createdAt: new Date('2026-11-02T10:00:00Z'),
        inspector: { id: 'qc-1', fullName: 'QC One', phone: null },
      },
    ])

    const result = await service.getFrameStatus('project-1')

    expect(qcTicket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { projectId: 'project-1', stage: QcStage.FRAME_INSTALLATION_INSPECTION },
      }),
    )
    expect(task.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { projectId: 'project-1', doorId: { not: null }, taskType: TaskType.FRAME_ASSEMBLY },
      }),
    )
    expect(result.doors[0]).toEqual(
      expect.objectContaining({
        frameQcFailReason: 'Góc ghép chưa kín',
        qcTickets: [
          expect.objectContaining({
            id: 'ticket-1',
            evidenceImages: ['frame-evidence-1'],
            inspector: { id: 'qc-1', fullName: 'QC One', phone: null },
          }),
        ],
      }),
    )
  })
})
