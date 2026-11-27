/* eslint-disable @typescript-eslint/require-await */

import { DoorType, ProjectStatus, QcStage, TaskStatus, TaskType, UserRole } from '@prisma/client'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { QcEvidenceStorageService } from '../../qc/qc-evidence-storage.service'
import { CheckInEvidenceSourceType } from '../dto/query-check-in-evidence.dto'
import { ProjectsService } from '../projects.service'

const mockAsync = () => jest.fn<(...args: unknown[]) => Promise<unknown>>()

describe('ProjectsService.getCheckInEvidences', () => {
  const prisma = {
    task: { findMany: mockAsync() },
    qcStageSession: { findMany: mockAsync() },
    door: { findMany: mockAsync() },
  }

  const evidenceStorage = {
    createDownloadUrl: jest.fn<(projectId: string, key: string) => Promise<string>>(),
  }

  const service = new ProjectsService(
    prisma as unknown as PrismaService,
    evidenceStorage as unknown as QcEvidenceStorageService,
  )

  beforeEach(() => {
    jest.clearAllMocks()
    evidenceStorage.createDownloadUrl.mockImplementation(
      async (projectId: string, key: string) => `https://b2.example.com/${projectId}/${key}`,
    )
  })

  it('aggregates worker tasks, QC stage check-ins, and door survey photos sorted newest-first with presigned URLs', async () => {
    prisma.task.findMany.mockResolvedValue([
      {
        id: 'task-1',
        projectId: 'proj-1',
        taskType: TaskType.CUT_ALUMINUM,
        status: TaskStatus.IN_PROGRESS,
        startedAt: new Date('2026-11-27T02:00:00.000Z'),
        progressImages: ['projects/proj-1/qc/cutting/cut-start.jpg'],
        assignedTo: { id: 'fab-1', fullName: 'Thợ Cắt A', phone: '0901111111', role: UserRole.WORKSHOP_FABRICATOR },
        project: {
          id: 'proj-1',
          code: 'PRJ-001',
          name: 'Nhà anh Nam',
          clientName: 'Anh Nam',
          clientAddress: 'Hà Nội',
          status: ProjectStatus.MANUFACTURING,
        },
        door: null,
      },
    ])

    prisma.qcStageSession.findMany.mockResolvedValue([
      {
        id: 'qc-sess-1',
        projectId: 'proj-1',
        stage: QcStage.MATERIAL_INSPECTION,
        evidenceKey: 'projects/proj-1/qc/cutting/qc-checkin.jpg',
        startedAt: new Date('2026-11-27T04:00:00.000Z'),
        inspector: { id: 'qc-1', fullName: 'QC Minh', phone: '0902222222', role: UserRole.QC_INSPECTOR },
        project: {
          id: 'proj-1',
          code: 'PRJ-001',
          name: 'Nhà anh Nam',
          clientName: 'Anh Nam',
          clientAddress: 'Hà Nội',
          status: ProjectStatus.MANUFACTURING,
        },
      },
    ])

    prisma.door.findMany.mockResolvedValue([
      {
        id: 'door-1',
        projectId: 'proj-1',
        code: 'D1',
        doorType: DoorType.CASEMENT_DOOR,
        surveyImageKey: 'projects/proj-1/qc/survey/door-1.jpg',
        project: {
          id: 'proj-1',
          code: 'PRJ-001',
          name: 'Nhà anh Nam',
          clientName: 'Anh Nam',
          clientAddress: 'Hà Nội',
          status: ProjectStatus.MANUFACTURING,
          updatedAt: new Date('2026-11-27T01:00:00.000Z'),
          assignedTo: { id: 'surv-1', fullName: 'Thợ Đo B', phone: '0903333333', role: UserRole.SURVEYOR },
        },
      },
    ])

    const res = await service.getCheckInEvidences({ page: 1, limit: 20 })

    expect(res.summary).toEqual({
      totalEvidences: 3,
      workerTaskCount: 1,
      qcCheckInCount: 1,
      doorSurveyCount: 1,
      byRole: {
        [UserRole.SURVEYOR]: 1,
        [UserRole.WORKSHOP_FABRICATOR]: 1,
        [UserRole.ON_SITE_INSTALLER]: 0,
        [UserRole.QC_INSPECTOR]: 1,
      },
    })

    // Sorted newest first: QC (04:00) -> Fabricator (02:00) -> Door survey (01:00)
    expect(res.items.map((i) => i.sourceType)).toEqual([
      CheckInEvidenceSourceType.QC_STAGE,
      CheckInEvidenceSourceType.WORKER_TASK,
      CheckInEvidenceSourceType.DOOR_SURVEY,
    ])
    expect(res.items[0].imageUrls).toEqual(['https://b2.example.com/proj-1/projects/proj-1/qc/cutting/qc-checkin.jpg'])
    expect(res.items[1].imageUrls).toEqual(['https://b2.example.com/proj-1/projects/proj-1/qc/cutting/cut-start.jpg'])
  })

  it('filters only QC_STAGE when role=QC_INSPECTOR and skips task/door queries', async () => {
    prisma.qcStageSession.findMany.mockResolvedValue([])

    const res = await service.getCheckInEvidences({ role: UserRole.QC_INSPECTOR })

    expect(prisma.task.findMany).not.toHaveBeenCalled()
    expect(prisma.door.findMany).not.toHaveBeenCalled()
    expect(prisma.qcStageSession.findMany).toHaveBeenCalledTimes(1)
    expect(res.items).toEqual([])
    expect(res.pagination.total).toBe(0)
  })
})
