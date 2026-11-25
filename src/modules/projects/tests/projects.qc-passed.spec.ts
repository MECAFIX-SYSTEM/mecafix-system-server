import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common'
import { ProjectStatus, QcItemStatus } from '@prisma/client'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { ProjectsService } from '../projects.service'
import { QcEvidenceStorageService } from '../../qc/qc-evidence-storage.service'

const mockAsync = () => jest.fn<(...args: unknown[]) => Promise<unknown>>()

describe('ProjectsService.markProjectQcPassed', () => {
  const tx = {
    project: {
      findUnique: mockAsync(),
      findMany: mockAsync(),
      update: mockAsync(),
      updateMany: mockAsync(),
      groupBy: mockAsync(),
    },
    door: {
      findUnique: mockAsync(),
      findMany: mockAsync(),
      count: mockAsync(),
      update: mockAsync(),
      updateMany: mockAsync(),
    },
    doorCutItem: {
      count: mockAsync(),
      findMany: mockAsync(),
    },
    doorGlassItem: {
      findMany: mockAsync(),
      count: mockAsync(),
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
    task: {
      findFirst: mockAsync(),
      update: mockAsync(),
      updateMany: mockAsync(),
      findMany: mockAsync(),
      create: mockAsync(),
    },
    user: {
      findMany: mockAsync(),
    },
    projectExpense: {
      findMany: mockAsync(),
      create: mockAsync(),
      findUnique: mockAsync(),
      update: mockAsync(),
      delete: mockAsync(),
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

  const INSPECTOR_ID = 'inspector-1'
  const PROJECT_ID = 'project-99'
  const PROJECT_CODE = 'PRJ-099'
  const TOTAL_DOORS = 5

  const baseProject = {
    id: PROJECT_ID,
    code: PROJECT_CODE,
    status: ProjectStatus.INSTALLING,
  }

  beforeEach(() => {
    jest.clearAllMocks()
    // Default happy-path mocks
    tx.project.findUnique.mockResolvedValue(baseProject)
    tx.project.updateMany.mockResolvedValue({ count: 1 })
    tx.auditLog.create.mockResolvedValue({ id: 'audit-qc' })

    // door.count: first call = totalDoors, second call = siteNotPassed=0, third call = handoverNotPassed=0
    tx.door.count
      .mockResolvedValueOnce(TOTAL_DOORS) // totalDoors
      .mockResolvedValueOnce(0) // siteNotPassed
      .mockResolvedValueOnce(0) // handoverNotPassed
  })

  // ─────────────────────────────────────────────────────────────────────────────
  // SUCCESS CASE
  // ─────────────────────────────────────────────────────────────────────────────
  it('should transition project from INSTALLING to QC_PASSED when all doors pass both QC checks', async () => {
    const result = await service.markProjectQcPassed(PROJECT_ID, INSPECTOR_ID)

    expect(result).toMatchObject({
      message: expect.stringContaining('QC_PASSED'),
      project: { id: PROJECT_ID, code: PROJECT_CODE, status: ProjectStatus.QC_PASSED },
      totalDoors: TOTAL_DOORS,
    })

    // updateMany called with correct condition
    expect(tx.project.updateMany).toHaveBeenCalledWith({
      where: { id: PROJECT_ID, status: ProjectStatus.INSTALLING },
      data: { status: ProjectStatus.QC_PASSED },
    })

    // audit log created
    expect(tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: INSPECTOR_ID,
          action: 'PROJECT_QC_PASSED',
          targetEntity: 'Project',
          targetId: PROJECT_ID,
        }),
      }),
    )
  })

  // ─────────────────────────────────────────────────────────────────────────────
  // ERROR: Project not found
  // ─────────────────────────────────────────────────────────────────────────────
  it('should throw NotFoundException when project does not exist', async () => {
    tx.project.findUnique.mockResolvedValue(null)

    await expect(service.markProjectQcPassed('non-existent', INSPECTOR_ID)).rejects.toThrow(NotFoundException)
  })

  // ─────────────────────────────────────────────────────────────────────────────
  // ERROR: Wrong status
  // ─────────────────────────────────────────────────────────────────────────────
  it.each([
    ProjectStatus.PENDING,
    ProjectStatus.MANUFACTURING,
    ProjectStatus.READY_TO_SHIP,
    ProjectStatus.QC_PASSED,
    ProjectStatus.HANDED_OVER,
  ])('should throw BadRequestException when project status is %s (not INSTALLING)', async (status) => {
    tx.project.findUnique.mockResolvedValue({ ...baseProject, status })

    await expect(service.markProjectQcPassed(PROJECT_ID, INSPECTOR_ID)).rejects.toThrow(BadRequestException)
    await expect(service.markProjectQcPassed(PROJECT_ID, INSPECTOR_ID)).rejects.toThrow(/INSTALLING/)
  })

  // ─────────────────────────────────────────────────────────────────────────────
  // ERROR: No doors in project
  // ─────────────────────────────────────────────────────────────────────────────
  it('should throw BadRequestException when project has no doors', async () => {
    tx.door.count.mockReset()
    tx.door.count.mockResolvedValue(0) // totalDoors = 0

    await expect(service.markProjectQcPassed(PROJECT_ID, INSPECTOR_ID)).rejects.toThrow(BadRequestException)
    await expect(service.markProjectQcPassed(PROJECT_ID, INSPECTOR_ID)).rejects.toThrow(/chưa có bộ cửa/)
  })

  // ─────────────────────────────────────────────────────────────────────────────
  // ERROR: Some doors have not passed site QC (siteQcStatus ≠ PASSED)
  // ─────────────────────────────────────────────────────────────────────────────
  it('should throw BadRequestException when some doors have not passed site QC', async () => {
    tx.door.count.mockReset()
    tx.door.count
      .mockResolvedValueOnce(TOTAL_DOORS) // totalDoors
      .mockResolvedValueOnce(2) // siteNotPassed = 2

    let caughtError: unknown
    try {
      await service.markProjectQcPassed(PROJECT_ID, INSPECTOR_ID)
    } catch (e) {
      caughtError = e
    }
    expect(caughtError).toBeInstanceOf(BadRequestException)
    expect((caughtError as BadRequestException).message).toMatch(/siteQcStatus/)
  })

  it('should include the count of non-passing doors in site QC error message', async () => {
    tx.door.count.mockReset()
    tx.door.count.mockResolvedValueOnce(TOTAL_DOORS).mockResolvedValueOnce(3) // 3 doors not passed

    await expect(service.markProjectQcPassed(PROJECT_ID, INSPECTOR_ID)).rejects.toThrow(/3\/5/)
  })

  // ─────────────────────────────────────────────────────────────────────────────
  // ERROR: All site QC passed but some handover QC not passed
  // ─────────────────────────────────────────────────────────────────────────────
  it('should throw BadRequestException when all site QC passed but some handover QC not passed', async () => {
    tx.door.count.mockReset()
    tx.door.count
      .mockResolvedValueOnce(TOTAL_DOORS) // totalDoors
      .mockResolvedValueOnce(0) // siteNotPassed = 0  ✓
      .mockResolvedValueOnce(1) // handoverNotPassed = 1  ✗

    let caughtError: unknown
    try {
      await service.markProjectQcPassed(PROJECT_ID, INSPECTOR_ID)
    } catch (e) {
      caughtError = e
    }
    expect(caughtError).toBeInstanceOf(BadRequestException)
    expect((caughtError as BadRequestException).message).toMatch(/handoverQcStatus/)
  })

  it('should include the count of non-passing doors in handover QC error message', async () => {
    tx.door.count.mockReset()
    tx.door.count
      .mockResolvedValueOnce(TOTAL_DOORS)
      .mockResolvedValueOnce(0) // site all pass
      .mockResolvedValueOnce(2) // handover: 2 not passed

    await expect(service.markProjectQcPassed(PROJECT_ID, INSPECTOR_ID)).rejects.toThrow(/2\/5/)
  })

  // ─────────────────────────────────────────────────────────────────────────────
  // ERROR: Optimistic concurrency conflict (updateMany returns count=0)
  // ─────────────────────────────────────────────────────────────────────────────
  it('should throw ConflictException when updateMany returns count=0 (race condition)', async () => {
    tx.project.updateMany.mockResolvedValue({ count: 0 })

    await expect(service.markProjectQcPassed(PROJECT_ID, INSPECTOR_ID)).rejects.toThrow(ConflictException)
  })

  // ─────────────────────────────────────────────────────────────────────────────
  // Verify door.count called with correct Prisma where clauses
  // ─────────────────────────────────────────────────────────────────────────────
  it('should check siteQcStatus with { not: PASSED } filter', async () => {
    await service.markProjectQcPassed(PROJECT_ID, INSPECTOR_ID)

    const doorCountCalls = tx.door.count.mock.calls
    // 2nd call = siteNotPassed check
    expect(doorCountCalls[1][0]).toMatchObject({
      where: { projectId: PROJECT_ID, siteQcStatus: { not: QcItemStatus.PASSED } },
    })
    // 3rd call = handoverNotPassed check
    expect(doorCountCalls[2][0]).toMatchObject({
      where: { projectId: PROJECT_ID, handoverQcStatus: { not: QcItemStatus.PASSED } },
    })
  })
})
