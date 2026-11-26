import { ForbiddenException } from '@nestjs/common'
import { ProjectStatus, UserRole } from '@prisma/client'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { CutListService } from '../cutlist.service'
import { QcEvidenceStorageService } from '../../qc/qc-evidence-storage.service'
import { ModuleRef } from '@nestjs/core'

const mockAsync = () => jest.fn<(...args: unknown[]) => Promise<unknown>>()

describe('CutListService cut item workflow', () => {
  const tx = {
    project: { findUnique: mockAsync() },
    doorCutItem: {
      findFirst: mockAsync(),
      updateMany: mockAsync(),
      findUnique: mockAsync(),
      findMany: mockAsync(),
      count: mockAsync(),
    },
    door: { findMany: mockAsync() },
    task: { findFirst: mockAsync(), count: mockAsync() },
    qcTicket: { findMany: mockAsync() },
    auditLog: { create: mockAsync() },
    cutListPlan: { findMany: mockAsync() },
    projectProfileTrim: { findMany: mockAsync() },
  }
  const prisma = {
    ...tx,
    $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
  }
  const evidenceStorage = {} as unknown as QcEvidenceStorageService
  const moduleRef = { get: jest.fn() } as unknown as ModuleRef
  const service = new CutListService(prisma as unknown as PrismaService, evidenceStorage, moduleRef)

  beforeEach(() => {
    jest.clearAllMocks()
    tx.cutListPlan.findMany.mockResolvedValue([])
    tx.projectProfileTrim.findMany.mockResolvedValue([])
  })

  it('marks a cut item complete only for the assigned fabricator', async () => {
    tx.project.findUnique.mockResolvedValue({
      id: 'project-1',
      code: 'PRJ-001',
      status: ProjectStatus.MANUFACTURING,
      assignedFabricatorId: 'fabricator-1',
    })
    tx.task.findFirst.mockResolvedValue({ id: 'task-1' })
    tx.doorCutItem.findFirst.mockResolvedValue({
      id: 'item-1',
      pieceLabel: 'D01-KBĐ',
      profileCode: 'C3303',
      isCut: false,
    })
    tx.doorCutItem.updateMany.mockResolvedValue({ count: 1 })
    tx.doorCutItem.findUnique.mockResolvedValue({
      id: 'item-1',
      projectId: 'project-1',
      pieceLabel: 'D01-KBĐ',
      profileCode: 'C3303',
      quantity: 2,
      isCut: true,
    })
    tx.auditLog.create.mockResolvedValue({ id: 'audit-1' })

    const result = await service.markCutItemComplete('project-1', 'item-1', 'fabricator-1')

    expect(tx.doorCutItem.updateMany).toHaveBeenCalledWith({
      where: { id: 'item-1', projectId: 'project-1', isCut: false },
      data: expect.objectContaining({
        isCut: true,
        cutById: 'fabricator-1',
        cutAt: expect.any(Date),
        qcStatus: 'PENDING',
        qcFailReason: null,
      }),
    })
    expect(result.item).toEqual(expect.objectContaining({ pieceLabel: 'D01-KBĐ', quantity: 2, isCut: true }))
    expect(tx.auditLog.create).toHaveBeenCalled()
  })

  it('denies a fabricator who is not assigned to the project', async () => {
    tx.project.findUnique.mockResolvedValue({
      id: 'project-1',
      code: 'PRJ-001',
      status: ProjectStatus.MANUFACTURING,
      assignedFabricatorId: 'another-fabricator',
    })

    await expect(service.markCutItemComplete('project-1', 'item-1', 'fabricator-1')).rejects.toThrow(ForbiddenException)
    expect(tx.doorCutItem.findFirst).not.toHaveBeenCalled()
  })

  it('returns only cut items and includes door and component details for an assigned installer', async () => {
    tx.project.findUnique.mockResolvedValue({
      id: 'project-1',
      code: 'PRJ-001',
      name: 'Project One',
      status: ProjectStatus.READY_TO_SHIP,
      assignedInstallers: [{ id: 'installer-1' }],
    })
    tx.task.count.mockResolvedValue(1)
    tx.doorCutItem.findMany.mockResolvedValue([
      {
        id: 'item-1',
        doorId: 'door-1',
        autoDoorLabel: 'D01',
        pieceLabel: 'D01-T-KBĐ',
        componentPosition: 'TOP',
        partName: 'Khung bao đứng',
        profileCode: 'C3303',
        profileName: 'Khung bao cửa đi',
        cutLengthMm: { toString: () => '2100' },
        cutAngleLeft: 45,
        cutAngleRight: 90,
        quantity: 1,
        isCut: true,
        isAssembled: false,
      },
    ])
    tx.door.findMany.mockResolvedValue([
      {
        id: 'door-1',
        code: 'D1',
        doorType: 'CASEMENT_DOOR',
        openingDirection: 'LEFT',
        rawWidth: { toString: () => '900' },
        rawHeight: { toString: () => '2100' },
        tasks: [],
      },
    ])

    const result = await service.getCutItemsForAssembly('project-1', 'installer-1', UserRole.ON_SITE_INSTALLER)

    expect(tx.doorCutItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ projectId: 'project-1', isCut: true }),
      }),
    )
    expect(result.doors[0].items[0]).toEqual(
      expect.objectContaining({
        pieceLabel: 'D01-T-KBĐ',
        componentPosition: 'TOP',
        cutLengthMm: 2100,
      }),
    )
    expect(result.doors[0]).toEqual(
      expect.objectContaining({
        doorCode: 'D1',
        rawWidthMm: 900,
        rawHeightMm: 2100,
      }),
    )
  })

  it('returns QC tickets and evidence on each cut item', async () => {
    tx.project.findUnique.mockResolvedValue({
      id: 'project-1',
      code: 'PRJ-001',
      status: ProjectStatus.MANUFACTURING,
      assignedFabricatorId: 'fabricator-1',
    })
    tx.doorCutItem.findMany.mockResolvedValue([
      {
        id: 'item-1',
        doorId: 'door-1',
        autoDoorLabel: 'D01',
        pieceLabel: 'D01-KBĐ',
        profileCode: 'C3303',
        cutLengthMm: { toString: () => '2100' },
        quantity: 1,
        isCut: true,
        qcStatus: 'REJECTED',
        qcFailReason: 'Sai chiều dài',
      },
    ])
    tx.qcTicket.findMany.mockResolvedValue([
      {
        id: 'ticket-1',
        cutItemId: 'item-1',
        isPassed: false,
        failReason: 'Sai chiều dài',
        checkItems: { pieceLabel: 'D01-KBĐ' },
        evidenceImages: ['cut-evidence-1'],
        createdAt: new Date('2026-11-02T10:00:00Z'),
        inspector: { id: 'qc-1', fullName: 'QC One', phone: null },
      },
    ])

    const result = await service.listCutItems('project-1', 'owner-1', UserRole.SHOP_OWNER)

    expect(result.items[0]).toEqual(
      expect.objectContaining({
        qcFailReason: 'Sai chiều dài',
        qcTickets: [
          expect.objectContaining({
            id: 'ticket-1',
            evidenceImages: ['cut-evidence-1'],
            inspector: { id: 'qc-1', fullName: 'QC One', phone: null },
          }),
        ],
      }),
    )
  })
})
