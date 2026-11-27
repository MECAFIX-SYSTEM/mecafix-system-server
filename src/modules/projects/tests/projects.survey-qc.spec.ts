import { BadRequestException, ConflictException } from '@nestjs/common'
import { ProjectStatus, QcStage, SurveyQcStatus, TaskStatus } from '@prisma/client'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { QcEvidenceStorageService } from '../../qc/qc-evidence-storage.service'
import { QcEvidenceCategory } from '../../qc/dto/qc-evidence-category.enum'
import { ProjectsService } from '../projects.service'

const asyncMock = () => jest.fn<(...args: unknown[]) => Promise<unknown>>()

describe('ProjectsService survey QC flow', () => {
  const tx = {
    door: {
      findFirst: asyncMock(),
      updateMany: asyncMock(),
      count: asyncMock(),
    },
    project: {
      updateMany: asyncMock(),
    },
    qcTicket: {
      create: asyncMock(),
    },
    qcStageSession: {
      findUnique: asyncMock(),
    },
    auditLog: {
      create: asyncMock(),
    },
    task: {
      findFirst: asyncMock(),
      update: asyncMock(),
    },
  }
  const prisma = {
    door: { findMany: asyncMock() },
    task: { findMany: asyncMock(), findUnique: asyncMock(), updateMany: asyncMock() },
    $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
  }
  const evidenceStorage = {
    assertEvidenceKeys: jest.fn<(...args: unknown[]) => Promise<void>>().mockResolvedValue(undefined),
  }
  const service = new ProjectsService(
    prisma as unknown as PrismaService,
    evidenceStorage as unknown as QcEvidenceStorageService,
  )

  beforeEach(() => {
    jest.clearAllMocks()
    tx.door.findFirst.mockResolvedValue({
      id: 'door-1',
      projectId: 'project-1',
      surveyQcStatus: SurveyQcStatus.PENDING,
      rawWidth: { toString: () => '900' },
      rawHeight: { toString: () => '2200' },
      componentMeasurements: [],
      project: { id: 'project-1', code: 'PRJ-001', status: ProjectStatus.SURVEYING },
    })
    tx.door.updateMany.mockResolvedValue({ count: 1 })
    tx.door.count.mockResolvedValue(0)
    tx.project.updateMany.mockResolvedValue({ count: 1 })
    tx.qcTicket.create.mockResolvedValue({ id: 'ticket-1' })
    tx.qcStageSession.findUnique.mockResolvedValue({ id: 'qc-session-1' })
    tx.auditLog.create.mockResolvedValue({ id: 'audit-1' })
    tx.task.findFirst.mockResolvedValue(null)
  })

  it('approves one pending door and quotes only when every door is approved', async () => {
    const result = await service.submitSurveyQc(
      'project-1',
      'door-1',
      { isPassed: true, checkItems: { dimensionsMatchOpening: true } },
      'qc-1',
    )

    expect(evidenceStorage.assertEvidenceKeys).toHaveBeenCalledWith('project-1', QcEvidenceCategory.SURVEY, [])
    expect(tx.door.updateMany).toHaveBeenCalledWith({
      where: { id: 'door-1', projectId: 'project-1', surveyQcStatus: SurveyQcStatus.PENDING },
      data: { surveyQcStatus: SurveyQcStatus.APPROVED },
    })
    expect(tx.qcTicket.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          stage: QcStage.SURVEY_INSPECTION,
          isPassed: true,
        }),
      }),
    )
    expect(result.projectStatus).toBe(ProjectStatus.QUOTED)
  })

  it('rejects a door with a reason and keeps the project surveying', async () => {
    tx.door.count.mockResolvedValue(1)
    tx.task.findFirst.mockResolvedValue({
      id: 'survey-task-1',
      startedAt: new Date('2026-11-01T10:00:00.000Z'),
      durationSeconds: 60,
    })

    const result = await service.submitSurveyQc(
      'project-1',
      'door-1',
      { isPassed: false, failReason: 'Chiều rộng khoang chưa chính xác' },
      'qc-1',
    )

    expect(tx.door.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { surveyQcStatus: SurveyQcStatus.REJECTED } }),
    )
    expect(tx.qcTicket.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          isPassed: false,
          failReason: 'Chiều rộng khoang chưa chính xác',
        }),
      }),
    )
    expect(tx.task.update).toHaveBeenCalledWith({
      where: { id: 'survey-task-1' },
      data: {
        status: TaskStatus.REWORK,
        reworkCount: { increment: 1 },
        reworkReason: 'Chiều rộng khoang chưa chính xác',
      },
    })
    expect(result.projectStatus).toBe(ProjectStatus.SURVEYING)
  })

  it('does not allow QC to decide a door that is not pending', async () => {
    tx.door.findFirst.mockResolvedValue({
      id: 'door-1',
      projectId: 'project-1',
      surveyQcStatus: SurveyQcStatus.APPROVED,
      project: { id: 'project-1', code: 'PRJ-001', status: ProjectStatus.SURVEYING },
    })

    await expect(service.submitSurveyQc('project-1', 'door-1', { isPassed: true }, 'qc-1')).rejects.toBeInstanceOf(
      ConflictException,
    )
    expect(tx.qcTicket.create).not.toHaveBeenCalled()
  })

  it('does not change project status outside the survey phase', async () => {
    tx.door.findFirst.mockResolvedValue({
      id: 'door-1',
      projectId: 'project-1',
      surveyQcStatus: SurveyQcStatus.PENDING,
      project: { id: 'project-1', code: 'PRJ-001', status: ProjectStatus.MANUFACTURING },
    })

    await expect(service.submitSurveyQc('project-1', 'door-1', { isPassed: true }, 'qc-1')).rejects.toBeInstanceOf(
      BadRequestException,
    )
    expect(tx.qcTicket.create).not.toHaveBeenCalled()
  })
})
