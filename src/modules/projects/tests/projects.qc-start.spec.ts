import { BadRequestException, NotFoundException } from '@nestjs/common'
import { ProjectStatus, QcStage } from '@prisma/client'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { QcEvidenceCategory } from '../../qc/dto/qc-evidence-category.enum'
import { QcEvidenceStorageService } from '../../qc/qc-evidence-storage.service'
import { ProjectsService } from '../projects.service'

const mockAsync = () => jest.fn<(...args: unknown[]) => Promise<unknown>>()

describe('ProjectsService QC stage start & check-in enforcement', () => {
  const tx = {
    project: {
      findUnique: mockAsync(),
    },
    door: {
      findFirst: mockAsync(),
    },
    qcStageSession: {
      findUnique: mockAsync(),
      findMany: mockAsync(),
      upsert: mockAsync(),
    },
    auditLog: {
      create: mockAsync(),
    },
  }

  const prisma = {
    ...tx,
    $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
  }

  const evidenceStorage = {
    assertEvidenceKeys: jest.fn<(...args: unknown[]) => Promise<void>>().mockResolvedValue(undefined),
    upload: jest.fn<(...args: unknown[]) => Promise<{ key: string; contentType: string; size: number }>>(),
    createDownloadUrl: jest.fn<(...args: unknown[]) => Promise<string>>(),
  }

  const service = new ProjectsService(
    prisma as unknown as PrismaService,
    evidenceStorage as unknown as QcEvidenceStorageService,
  )

  const qcPhoto = { buffer: Buffer.from('qc-checkin'), mimetype: 'image/jpeg', size: 10 }

  beforeEach(() => {
    jest.clearAllMocks()
    tx.project.findUnique.mockResolvedValue({ id: 'project-A', code: 'PRJ-A', status: ProjectStatus.MANUFACTURING })
    tx.auditLog.create.mockResolvedValue({ id: 'audit-1' })
    evidenceStorage.upload.mockResolvedValue({
      key: 'projects/project-A/qc/survey/checkin.jpg',
      contentType: 'image/jpeg',
      size: 10,
    })
    evidenceStorage.createDownloadUrl.mockResolvedValue('https://b2.example.com/checkin.jpg')
  })

  it('rejects startQcStage when project is not found', async () => {
    tx.project.findUnique.mockResolvedValueOnce(null)

    await expect(service.startQcStage('missing', QcStage.SURVEY_INSPECTION, 'qc-1', qcPhoto)).rejects.toBeInstanceOf(
      NotFoundException,
    )
  })

  it('rejects startQcStage when check-in photo is missing', async () => {
    await expect(
      service.startQcStage('project-A', QcStage.SURVEY_INSPECTION, 'qc-1', undefined),
    ).rejects.toBeInstanceOf(BadRequestException)
    expect(evidenceStorage.upload).not.toHaveBeenCalled()
    expect(tx.qcStageSession.upsert).not.toHaveBeenCalled()
  })

  it('uploads check-in photo and upserts QcStageSession for (projectId, stage, inspectorId)', async () => {
    const startedAt = new Date('2026-11-27T06:00:00.000Z')
    tx.qcStageSession.upsert.mockResolvedValue({
      id: 'session-1',
      projectId: 'project-A',
      stage: QcStage.MATERIAL_INSPECTION,
      inspectorId: 'qc-1',
      evidenceKey: 'projects/project-A/qc/survey/checkin.jpg',
      startedAt,
    })

    const res = await service.startQcStage('project-A', QcStage.MATERIAL_INSPECTION, 'qc-1', qcPhoto)

    expect(evidenceStorage.upload).toHaveBeenCalledWith('project-A', QcEvidenceCategory.CUTTING, qcPhoto, 'qc-1')
    expect(tx.qcStageSession.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          projectId_stage_inspectorId: {
            projectId: 'project-A',
            stage: QcStage.MATERIAL_INSPECTION,
            inspectorId: 'qc-1',
          },
        },
      }),
    )
    expect(res).toMatchObject({
      id: 'session-1',
      stage: QcStage.MATERIAL_INSPECTION,
      evidenceUrl: 'https://b2.example.com/checkin.jpg',
    })
  })

  it('getQcStartStatus returns started=false when stage has not been started', async () => {
    tx.qcStageSession.findMany.mockResolvedValue([])

    const res = await service.getQcStartStatus('project-B', 'qc-1', QcStage.SURVEY_INSPECTION)

    expect(res).toEqual({
      projectId: 'project-B',
      stage: QcStage.SURVEY_INSPECTION,
      started: false,
      startedStages: [],
      sessions: [],
    })
  })

  it('blocks submitSurveyQc when QC has not started SURVEY_INSPECTION for that project', async () => {
    tx.door.findFirst.mockResolvedValue({
      id: 'door-1',
      projectId: 'project-A',
      project: { id: 'project-A', code: 'PRJ-A', status: ProjectStatus.SURVEYING },
    })
    tx.qcStageSession.findUnique.mockResolvedValue(null)

    await expect(service.submitSurveyQc('project-A', 'door-1', { isPassed: true }, 'qc-1')).rejects.toThrow(
      /SURVEY_INSPECTION/,
    )
  })

  it('blocks submitCuttingQc when QC has not started CUTTING_INSPECTION for that project', async () => {
    tx.qcStageSession.findUnique.mockResolvedValue(null)

    await expect(
      service.submitCuttingQc('project-A', { isPassed: true, checkItems: { ok: true } }, 'qc-1'),
    ).rejects.toThrow(/CUTTING_INSPECTION/)
  })

  it('blocks submitSiteQc when QC has not started ON_SITE_INSPECTION for that project', async () => {
    tx.project.findUnique.mockResolvedValue({
      id: 'project-A',
      code: 'PRJ-A',
      status: ProjectStatus.INSTALLING,
      assignedInstallers: [],
    })
    tx.qcStageSession.findUnique.mockResolvedValue(null)

    await expect(
      service.submitSiteQc('project-A', 'door-1', 'qc-1', {
        isPassed: true,
        checkItems: {
          frameAndFixing: true,
          aestheticsAndJoints: true,
          operation: true,
          waterproofing: true,
        },
        evidenceKeys: ['k1'],
      }),
    ).rejects.toThrow(/ON_SITE_INSPECTION/)
  })
})
