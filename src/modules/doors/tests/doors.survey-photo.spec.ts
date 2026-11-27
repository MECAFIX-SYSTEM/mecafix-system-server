import { BadRequestException } from '@nestjs/common'
import { DoorType, ProjectStatus, SurveyQcStatus, UserRole } from '@prisma/client'
import { Decimal } from '@prisma/client/runtime/client'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { QcEvidenceCategory } from '../../qc/dto/qc-evidence-category.enum'
import { QcEvidenceStorageService } from '../../qc/qc-evidence-storage.service'
import { DoorsService } from '../doors.service'

const mockAsync = () => jest.fn<(...args: unknown[]) => Promise<unknown>>()

describe('DoorsService.update survey photo requirement', () => {
  const tx = {
    door: {
      findUnique: mockAsync(),
      findMany: mockAsync(),
      updateMany: mockAsync(),
      update: mockAsync(),
    },
    task: {
      findFirst: mockAsync(),
    },
    project: {
      update: mockAsync(),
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
    upload: jest.fn<(...args: unknown[]) => Promise<{ key: string; contentType: string; size: number }>>(),
    assertEvidenceKeys: jest.fn<(...args: unknown[]) => Promise<void>>().mockResolvedValue(undefined),
    createDownloadUrl: jest.fn<(...args: unknown[]) => Promise<string>>(),
  }

  const service = new DoorsService(
    prisma as unknown as PrismaService,
    evidenceStorage as unknown as QcEvidenceStorageService,
  )

  const surveyPhoto = { buffer: Buffer.from('door-photo'), mimetype: 'image/jpeg', size: 12 }

  const baseDoor = {
    id: 'door-1',
    projectId: 'project-1',
    code: 'D1',
    doorType: DoorType.CASEMENT_DOOR,
    system: 'XINGFA_65',
    glassType: 'TEMPERED_8MM',
    openingDirection: null,
    rawWidth: new Decimal(0),
    rawHeight: new Decimal(0),
    numPanels: 1,
    quantity: 1,
    framePriceSnapshot: new Decimal(1500000),
    glassPriceSnapshot: new Decimal(500000),
    systemFormulaSnapshot: null,
    componentMeasurements: null,
    componentPanels: null,
    surveyQcStatus: SurveyQcStatus.NOT_SUBMITTED,
    surveyImageKey: null,
    variantRule: null,
    project: {
      id: 'project-1',
      code: 'PRJ-001',
      status: ProjectStatus.SURVEYING,
      assignedToId: 'surveyor-1',
      unitPricePerM2: new Decimal(1500000),
    },
  }

  beforeEach(() => {
    jest.clearAllMocks()
    tx.door.findUnique.mockResolvedValue(baseDoor)
    tx.task.findFirst.mockResolvedValue({ id: 'task-1' })
    tx.door.updateMany.mockResolvedValue({ count: 1 })
    tx.door.findMany.mockResolvedValue([])
    tx.project.update.mockResolvedValue({})
    tx.auditLog.create.mockResolvedValue({ id: 'audit-1' })
    evidenceStorage.upload.mockResolvedValue({
      key: 'projects/project-1/qc/survey/door-1.jpg',
      contentType: 'image/jpeg',
      size: 12,
    })
    evidenceStorage.createDownloadUrl.mockResolvedValue('https://b2.example.com/door-1.jpg')
  })

  it('rejects SURVEYOR measurement update when no photo is provided and door has no surveyImageKey', async () => {
    await expect(
      service.update('door-1', { rawWidth: 900, rawHeight: 2200 }, 'surveyor-1', UserRole.SURVEYOR),
    ).rejects.toBeInstanceOf(BadRequestException)

    expect(evidenceStorage.upload).not.toHaveBeenCalled()
    expect(tx.door.update).not.toHaveBeenCalled()
  })

  it('uploads photo and saves surveyImageKey when SURVEYOR provides file', async () => {
    tx.door.update.mockResolvedValue({
      ...baseDoor,
      rawWidth: new Decimal(900),
      rawHeight: new Decimal(2200),
      glassWidthTheory: new Decimal(755),
      glassHeightTheory: new Decimal(2055),
      surveyQcStatus: SurveyQcStatus.PENDING,
      surveyImageKey: 'projects/project-1/qc/survey/door-1.jpg',
    })

    const res = await service.update(
      'door-1',
      { rawWidth: 900, rawHeight: 2200 },
      'surveyor-1',
      UserRole.SURVEYOR,
      surveyPhoto,
    )

    expect(evidenceStorage.upload).toHaveBeenCalledWith(
      'project-1',
      QcEvidenceCategory.SURVEY,
      surveyPhoto,
      'surveyor-1',
    )
    expect(tx.door.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'door-1' },
        data: expect.objectContaining({
          surveyImageKey: 'projects/project-1/qc/survey/door-1.jpg',
        }),
      }),
    )
    expect(res.surveyImageKey).toBe('projects/project-1/qc/survey/door-1.jpg')
    expect(res.surveyImageUrl).toBe('https://b2.example.com/door-1.jpg')
  })

  it('allows SHOP_OWNER to update door measurements without a photo', async () => {
    tx.door.update.mockResolvedValue({
      ...baseDoor,
      rawWidth: new Decimal(900),
      rawHeight: new Decimal(2200),
      glassWidthTheory: new Decimal(755),
      glassHeightTheory: new Decimal(2055),
      surveyQcStatus: SurveyQcStatus.PENDING,
    })

    await service.update('door-1', { rawWidth: 900, rawHeight: 2200 }, 'owner-1', UserRole.SHOP_OWNER)

    expect(evidenceStorage.upload).not.toHaveBeenCalled()
    expect(tx.door.update).toHaveBeenCalled()
  })
})
