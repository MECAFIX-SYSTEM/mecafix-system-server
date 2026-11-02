import { GlassOrderStatus, GlassType, ProjectStatus, QcItemStatus, QcStage, UserRole } from '@prisma/client'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { GlassService } from '../glassorder.service'

describe('GlassService QC failure reasons', () => {
  const project = { findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>() }
  const door = { findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>() }
  const doorGlassItem = { findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>() }
  const qcTicket = { findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>() }
  const prisma = { project, door, doorGlassItem, qcTicket }
  const service = new GlassService(prisma as unknown as PrismaService)

  beforeEach(() => {
    jest.clearAllMocks()
    project.findUnique.mockResolvedValue({
      id: 'project-1',
      code: 'PRJ-001',
      status: ProjectStatus.MANUFACTURING,
    })
    door.findMany.mockResolvedValue([{ id: 'door-1', code: 'D01', doorType: 'CASEMENT_DOOR', quantity: 1 }])
    doorGlassItem.findMany.mockResolvedValue([
      {
        id: 'glass-1',
        doorId: 'door-1',
        autoDoorLabel: 'D01',
        glassLabel: 'K-D01',
        componentPosition: null,
        glassType: GlassType.TEMPERED_8MM,
        status: GlassOrderStatus.ORDERED,
        widthMm: 800,
        heightMm: 1200,
        quantity: 1,
      },
    ])
  })

  it('returns the latest individual glass rejection reason and QC status', async () => {
    qcTicket.findMany.mockResolvedValue([
      {
        id: 'ticket-1',
        isPassed: false,
        failReason: 'K-D01: Có vết xước',
        checkItems: {
          glasses: [
            {
              glassItemId: 'glass-1',
              isPassed: false,
              failReason: 'Có vết xước',
              evidenceKeys: ['glass-evidence-1'],
            },
          ],
        },
        evidenceImages: ['glass-evidence-1'],
        createdAt: new Date('2026-11-02T10:00:00Z'),
        inspector: { id: 'qc-1', fullName: 'QC One', phone: null },
      },
    ])

    const result = await service.getProjectGlass('project-1', UserRole.QC_INSPECTOR)

    expect(qcTicket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { projectId: 'project-1', stage: QcStage.GLASS_INSPECTION },
        orderBy: { createdAt: 'desc' },
      }),
    )
    expect(result.doors[0].glasses[0]).toEqual(
      expect.objectContaining({
        id: 'glass-1',
        qcStatus: QcItemStatus.REJECTED,
        failReason: 'Có vết xước',
        qcTickets: [
          expect.objectContaining({
            id: 'ticket-1',
            inspector: { id: 'qc-1', fullName: 'QC One', phone: null },
            evidenceImages: ['glass-evidence-1'],
          }),
        ],
      }),
    )
  })

  it('clears an older rejection after the glass passes a later QC inspection', async () => {
    qcTicket.findMany.mockResolvedValue([
      {
        isPassed: true,
        failReason: null,
        checkItems: { glasses: [{ glassItemId: 'glass-1', isPassed: true }] },
        createdAt: new Date('2026-11-02T11:00:00Z'),
      },
      {
        isPassed: false,
        failReason: 'K-D01: Có vết xước',
        checkItems: {
          glasses: [{ glassItemId: 'glass-1', isPassed: false, failReason: 'Có vết xước' }],
        },
        createdAt: new Date('2026-11-02T10:00:00Z'),
      },
    ])

    const result = await service.getProjectGlass('project-1', UserRole.QC_INSPECTOR)

    expect(result.doors[0].glasses[0]).toEqual(
      expect.objectContaining({
        qcStatus: QcItemStatus.PASSED,
        failReason: null,
      }),
    )
  })
})
