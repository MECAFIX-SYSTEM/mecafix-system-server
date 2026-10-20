import { BadRequestException } from '@nestjs/common'
import { GlassOrderStatus, ProjectStatus, QcStage } from '@prisma/client'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { ProjectsService } from '../projects.service'
import { QcEvidenceStorageService } from '../qc-evidence-storage.service'

const mockAsync = () => jest.fn<(...args: unknown[]) => Promise<unknown>>()

describe('ProjectsService production QC flow', () => {
  const tx = {
    project: {
      findUnique: mockAsync(),
      updateMany: mockAsync(),
    },
    qcTicket: {
      create: mockAsync(),
      findFirst: mockAsync(),
      findMany: mockAsync(),
    },
    glassOrder: {
      findUnique: mockAsync(),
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
    assertEvidenceKeys: jest.fn<(...args: unknown[]) => Promise<void>>().mockResolvedValue(undefined),
  }
  const service = new ProjectsService(
    prisma as unknown as PrismaService,
    evidenceStorage as unknown as QcEvidenceStorageService,
  )

  beforeEach(() => {
    jest.clearAllMocks()
    tx.project.findUnique.mockResolvedValue({
      id: 'project-1',
      code: 'PRJ-001',
      status: ProjectStatus.PRODUCTION_CONFIRMED,
    })
    tx.project.updateMany.mockResolvedValue({ count: 1 })
    tx.qcTicket.create.mockResolvedValue({ id: 'qc-1' })
    tx.auditLog.create.mockResolvedValue({ id: 'audit-1' })
  })

  it('moves a project to MANUFACTURING only after cutting QC passes', async () => {
    const result = await service.submitCuttingQc(
      'project-1',
      { isPassed: true, checkItems: { matchesCutList: true } },
      'qc-user-1',
    )

    expect(tx.qcTicket.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ stage: QcStage.CUTTING_INSPECTION, isPassed: true }),
      }),
    )
    expect(tx.project.updateMany).toHaveBeenCalledWith({
      where: { id: 'project-1', status: ProjectStatus.PRODUCTION_CONFIRMED },
      data: { status: ProjectStatus.MANUFACTURING },
    })
    expect(result.projectStatus).toBe(ProjectStatus.MANUFACTURING)
  })

  it('records cutting failures with evidence and keeps the project in PRODUCTION_CONFIRMED', async () => {
    const result = await service.submitCuttingQc(
      'project-1',
      {
        isPassed: false,
        failReason: 'Length mismatch',
        checkItems: { matchesCutList: false },
        evidenceKeys: ['projects/project-1/qc/cutting/cut-failure.jpg'],
      },
      'qc-user-1',
    )

    expect(tx.project.updateMany).not.toHaveBeenCalled()
    expect(result.projectStatus).toBe(ProjectStatus.PRODUCTION_CONFIRMED)
    expect(tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ action: 'QC_CUTTING_REJECTED' }) }),
    )
  })

  it('rejects READY_TO_SHIP unless the latest frame and glass inspections passed', async () => {
    tx.project.findUnique.mockResolvedValue({
      id: 'project-1',
      code: 'PRJ-001',
      status: ProjectStatus.MANUFACTURING,
    })
    tx.qcTicket.findFirst.mockResolvedValueOnce({ isPassed: true }).mockResolvedValueOnce({ isPassed: false })
    tx.glassOrder.findUnique.mockResolvedValue({ status: GlassOrderStatus.DELIVERED })

    await expect(service.markReadyToShip('project-1', 'qc-user-1')).rejects.toThrow(BadRequestException)
    expect(tx.project.updateMany).not.toHaveBeenCalled()
  })

  it('keeps a failed glass order in ORDERED and stores the failed pane measurements', async () => {
    tx.project.findUnique.mockResolvedValue({
      id: 'project-1',
      code: 'PRJ-001',
      status: ProjectStatus.MANUFACTURING,
    })
    tx.glassOrder.findUnique.mockResolvedValue({ id: 'glass-order-1', status: GlassOrderStatus.DELIVERED })
    tx.glassOrder.update.mockResolvedValue({ id: 'glass-order-1', status: GlassOrderStatus.ORDERED })

    await service.submitGlassQc(
      'project-1',
      {
        allItemsInspected: true,
        items: [
          {
            glassRef: 'D01-GLASS-01',
            expectedWidthMm: 780,
            expectedHeightMm: 1420,
            actualWidthMm: 788,
            actualHeightMm: 1420,
            isPassed: false,
            failReason: 'Width over by 8 mm',
            evidenceKeys: ['projects/project-1/qc/glass/glass-failure.jpg'],
          },
        ],
      },
      'qc-user-1',
    )

    expect(tx.glassOrder.update).toHaveBeenCalledWith({
      where: { id: 'glass-order-1' },
      data: { status: GlassOrderStatus.ORDERED },
    })
    expect(tx.qcTicket.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          stage: QcStage.GLASS_INSPECTION,
          isPassed: false,
          failReason: 'D01-GLASS-01: Width over by 8 mm',
        }),
      }),
    )
  })

  it('changes an order to DELIVERED only when every submitted glass item passes', async () => {
    tx.project.findUnique.mockResolvedValue({
      id: 'project-1',
      code: 'PRJ-001',
      status: ProjectStatus.MANUFACTURING,
    })
    tx.glassOrder.findUnique.mockResolvedValue({ id: 'glass-order-1', status: GlassOrderStatus.ORDERED })
    tx.glassOrder.update.mockResolvedValue({ id: 'glass-order-1', status: GlassOrderStatus.DELIVERED })

    await service.submitGlassQc(
      'project-1',
      {
        allItemsInspected: true,
        items: [
          {
            glassRef: 'D01-GLASS-01',
            expectedWidthMm: 780,
            expectedHeightMm: 1420,
            actualWidthMm: 780,
            actualHeightMm: 1420,
            isPassed: true,
          },
        ],
      },
      'qc-user-1',
    )

    expect(tx.glassOrder.update).toHaveBeenCalledWith({
      where: { id: 'glass-order-1' },
      data: { status: GlassOrderStatus.DELIVERED },
    })
  })

  it('requires QC to affirm all glass items were inspected before accepting delivery', async () => {
    await expect(
      service.submitGlassQc('project-1', { allItemsInspected: false, items: [] }, 'qc-user-1'),
    ).rejects.toThrow(BadRequestException)

    expect(tx.project.findUnique).not.toHaveBeenCalled()
    expect(tx.qcTicket.create).not.toHaveBeenCalled()
  })

  it('moves to READY_TO_SHIP only after the latest frame and glass inspections pass', async () => {
    tx.project.findUnique.mockResolvedValue({
      id: 'project-1',
      code: 'PRJ-001',
      status: ProjectStatus.MANUFACTURING,
    })
    tx.qcTicket.findFirst.mockResolvedValueOnce({ isPassed: true }).mockResolvedValueOnce({ isPassed: true })
    tx.glassOrder.findUnique.mockResolvedValue({ status: GlassOrderStatus.DELIVERED })

    const result = await service.markReadyToShip('project-1', 'qc-user-1')

    expect(tx.project.updateMany).toHaveBeenCalledWith({
      where: { id: 'project-1', status: ProjectStatus.MANUFACTURING },
      data: { status: ProjectStatus.READY_TO_SHIP },
    })
    expect(result.project.status).toBe(ProjectStatus.READY_TO_SHIP)
  })
})
