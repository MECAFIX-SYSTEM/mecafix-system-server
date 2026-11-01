import { BadRequestException, NotFoundException } from '@nestjs/common'
import { GlassOrderStatus, ProjectStatus, QcItemStatus, QcStage, UserRole } from '@prisma/client'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { ProjectsService } from '../projects.service'
import { QcEvidenceStorageService } from '../../qc/qc-evidence-storage.service'
import { QcEvidenceCategory } from '../../qc/dto/qc-evidence-category.enum'
import { QcOverviewTab } from '../dto/query-qc-overview.dto'

const mockAsync = () => jest.fn<(...args: unknown[]) => Promise<unknown>>()

describe('ProjectsService production QC flow', () => {
  const tx = {
    project: {
      findUnique: mockAsync(),
      findMany: mockAsync(),
      groupBy: mockAsync(),
      update: mockAsync(),
      updateMany: mockAsync(),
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
    tx.door.count.mockResolvedValue(0)
    tx.door.findMany.mockResolvedValue([])
    tx.doorCutItem.count.mockImplementation((args?: { where?: Record<string, unknown> }) => {
      if (args?.where?.OR || args?.where?.isAssembled === false) {
        return Promise.resolve(0)
      }
      return Promise.resolve(1)
    })
    tx.doorCutItem.findMany.mockResolvedValue([])
    tx.doorGlassItem.count.mockImplementation((args?: { where?: Record<string, unknown> }) => {
      if (args?.where?.status) {
        return Promise.resolve(0)
      }
      return Promise.resolve(1)
    })
    tx.qcTicket.create.mockResolvedValue({ id: 'qc-1' })
    tx.auditLog.create.mockResolvedValue({ id: 'audit-1' })
    tx.task.findFirst.mockResolvedValue(null)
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

  it('rejects READY_TO_SHIP while any door glass remains undelivered', async () => {
    tx.project.findUnique.mockResolvedValue({
      id: 'project-1',
      code: 'PRJ-001',
      status: ProjectStatus.MANUFACTURING,
    })
    tx.qcTicket.findFirst.mockResolvedValueOnce({ isPassed: true })
    tx.door.count.mockResolvedValue(1)
    tx.doorGlassItem.count.mockImplementation((args?: { where?: Record<string, unknown> }) => {
      if (args?.where?.status) {
        return Promise.resolve(1)
      }
      return Promise.resolve(1)
    })
    tx.glassOrder.findUnique.mockResolvedValue({ status: GlassOrderStatus.DELIVERED })

    await expect(service.markReadyToShip('project-1', 'qc-user-1')).rejects.toThrow(BadRequestException)
    expect(tx.project.updateMany).not.toHaveBeenCalled()
  })

  // it('delivers each passed door while keeping a failed door ORDERED with evidence', async () => {
  //   tx.project.findUnique.mockResolvedValue({
  //     id: 'project-1',
  //     code: 'PRJ-001',
  //     status: ProjectStatus.MANUFACTURING,
  //   })
  //   tx.glassOrder.findUnique.mockResolvedValue({ id: 'glass-order-1', status: GlassOrderStatus.ORDERED })
  //   tx.door.findMany.mockResolvedValue([
  //     { id: 'door-1', code: 'D1', glassStatus: GlassOrderStatus.ORDERED },
  //     { id: 'door-2', code: 'D2', glassStatus: GlassOrderStatus.ORDERED },
  //   ])
  //   tx.doorGlassItem.findMany.mockResolvedValue([
  //     {
  //       id: 'glass-1',
  //       doorId: 'door-1',
  //       glassLabel: 'K-D1',
  //       componentPosition: 'SINGLE',
  //       glassType: 'TEMPERED_8MM',
  //       widthMm: 780,
  //       heightMm: 1420,
  //       quantity: 1,
  //     },
  //     {
  //       id: 'glass-2',
  //       doorId: 'door-2',
  //       glassLabel: 'K-D2',
  //       componentPosition: 'SINGLE',
  //       glassType: 'TEMPERED_8MM',
  //       widthMm: 780,
  //       heightMm: 1420,
  //       quantity: 1,
  //     },
  //   ])
  //   tx.door.updateMany.mockResolvedValue({ count: 1 })

  //   // const result = await service.submitGlassQc(
  //   //   'project-1',
  //   //   {
  //   //     doors: [
  //   //       {
  //   //         doorId: 'door-1',
  //   //         glasses: [
  //   //           {
  //   //             glassItemId: 'glass-1',
  //   //             actualWidthMm: 780,
  //   //             actualHeightMm: 1420,
  //   //             isPassed: true,
  //   //           },
  //   //         ],
  //   //       },
  //   //       {
  //   //         doorId: 'door-2',
  //   //         glasses: [
  //   //           {
  //   //             glassItemId: 'glass-2',
  //   //             actualWidthMm: 788,
  //   //             actualHeightMm: 1420,
  //   //             isPassed: false,
  //   //             failReason: 'Width over by 8 mm',
  //   //             evidenceKeys: ['projects/project-1/qc/glass/glass-failure.jpg'],
  //   //           },
  //   //         ],
  //   //       },
  //   //     ],
  //   //   },
  //   //   'qc-user-1',
  //   // )

  //   expect(tx.door.updateMany).toHaveBeenCalledTimes(1)
  //   expect(tx.door.updateMany).toHaveBeenCalledWith({
  //     where: { id: 'door-1', projectId: 'project-1', glassStatus: GlassOrderStatus.ORDERED },
  //     data: { glassStatus: GlassOrderStatus.DELIVERED },
  //   })
  //   expect(tx.glassOrder.update).not.toHaveBeenCalled()
  //   // expect(result.doors).toEqual([
  //   //   expect.objectContaining({ doorId: 'door-1', glassStatus: GlassOrderStatus.DELIVERED, isPassed: true }),
  //   //   expect.objectContaining({ doorId: 'door-2', glassStatus: GlassOrderStatus.ORDERED, isPassed: false }),
  //   // ])
  //   expect(tx.qcTicket.create).toHaveBeenCalledTimes(2)
  //   expect(tx.qcTicket.create).toHaveBeenLastCalledWith(
  //     expect.objectContaining({
  //       data: expect.objectContaining({
  //         doorId: 'door-2',
  //         stage: QcStage.GLASS_INSPECTION,
  //         isPassed: false,
  //         failReason: 'K-D2: Width over by 8 mm',
  //         evidenceImages: ['projects/project-1/qc/glass/glass-failure.jpg'],
  //       }),
  //     }),
  //   )
  // })

  // it('allows QC to submit only selected doors and leaves omitted doors ORDERED', async () => {
  //   tx.project.findUnique.mockResolvedValue({
  //     id: 'project-1',
  //     code: 'PRJ-001',
  //     status: ProjectStatus.MANUFACTURING,
  //   })
  //   tx.glassOrder.findUnique.mockResolvedValue({ id: 'glass-order-1', status: GlassOrderStatus.ORDERED })
  //   tx.door.findMany.mockResolvedValue([
  //     { id: 'door-1', code: 'D1', glassStatus: GlassOrderStatus.ORDERED },
  //     { id: 'door-2', code: 'D2', glassStatus: GlassOrderStatus.ORDERED },
  //   ])
  //   tx.doorGlassItem.findMany.mockResolvedValue([
  //     {
  //       id: 'glass-1',
  //       doorId: 'door-1',
  //       glassLabel: 'K-D1',
  //       componentPosition: 'SINGLE',
  //       glassType: 'TEMPERED_8MM',
  //       widthMm: 780,
  //       heightMm: 1420,
  //       quantity: 1,
  //     },
  //   ])
  //   tx.door.updateMany.mockResolvedValue({ count: 1 })

  //   const result = await service.submitGlassQc(
  //     'project-1',
  //     {
  //       doors: [
  //         {
  //           doorId: 'door-1',
  //           glasses: [
  //             {
  //               glassItemId: 'glass-1',
  //               actualWidthMm: 780,
  //               actualHeightMm: 1420,
  //               isPassed: true,
  //             },
  //           ],
  //         },
  //       ],
  //     },
  //     'qc-user-1',
  //   )

  //   expect(result.doors).toEqual([
  //     expect.objectContaining({ doorId: 'door-1', glassStatus: GlassOrderStatus.DELIVERED, isPassed: true }),
  //   ])
  //   expect(tx.door.updateMany).toHaveBeenCalledTimes(1)
  //   expect(tx.glassOrder.update).not.toHaveBeenCalled()
  //   expect(result.glassOrder.status).toBe(GlassOrderStatus.ORDERED)
  // })

  // it('changes a door and the project glass order to DELIVERED after all doors pass', async () => {
  //   tx.project.findUnique.mockResolvedValue({
  //     id: 'project-1',
  //     code: 'PRJ-001',
  //     status: ProjectStatus.MANUFACTURING,
  //   })
  //   tx.glassOrder.findUnique.mockResolvedValue({ id: 'glass-order-1', status: GlassOrderStatus.ORDERED })
  //   tx.glassOrder.update.mockResolvedValue({ id: 'glass-order-1', status: GlassOrderStatus.DELIVERED })
  //   tx.door.findMany.mockResolvedValue([{ id: 'door-1', code: 'D1', glassStatus: GlassOrderStatus.ORDERED }])
  //   tx.doorGlassItem.findMany.mockResolvedValue([
  //     {
  //       id: 'glass-1',
  //       doorId: 'door-1',
  //       glassLabel: 'K-D1',
  //       componentPosition: 'SINGLE',
  //       glassType: 'TEMPERED_8MM',
  //       widthMm: 780,
  //       heightMm: 1420,
  //       quantity: 1,
  //     },
  //   ])
  //   tx.door.updateMany.mockResolvedValue({ count: 1 })

  //   // await service.submitGlassQc(
  //   //   'project-1',
  //   //   {
  //   //     doors: [
  //   //       {
  //   //         doorId: 'door-1',
  //   //         glasses: [
  //   //           {
  //   //             glassItemId: 'glass-1',
  //   //             actualWidthMm: 780,
  //   //             actualHeightMm: 1420,
  //   //             isPassed: true,
  //   //           },
  //   //         ],
  //   //       },
  //   //     ],
  //   //   },
  //   //   'qc-user-1',
  //   // )

  //   expect(tx.door.updateMany).toHaveBeenCalledWith({
  //     where: { id: 'door-1', projectId: 'project-1', glassStatus: GlassOrderStatus.ORDERED },
  //     data: { glassStatus: GlassOrderStatus.DELIVERED },
  //   })
  //   expect(tx.glassOrder.update).toHaveBeenCalledWith({
  //     where: { id: 'glass-order-1', status: GlassOrderStatus.ORDERED },
  //     data: { status: GlassOrderStatus.DELIVERED },
  //   })
  // })

  // it('rejects glass QC payloads that omit any expected pane', async () => {
  //   tx.project.findUnique.mockResolvedValue({
  //     id: 'project-1',
  //     code: 'PRJ-001',
  //     status: ProjectStatus.MANUFACTURING,
  //   })
  //   tx.glassOrder.findUnique.mockResolvedValue({ id: 'glass-order-1', status: GlassOrderStatus.ORDERED })
  //   tx.door.findMany.mockResolvedValue([{ id: 'door-1', code: 'D1', glassStatus: GlassOrderStatus.ORDERED }])
  //   tx.doorGlassItem.findMany.mockResolvedValue([
  //     {
  //       id: 'glass-1',
  //       doorId: 'door-1',
  //       glassLabel: 'K-D1-A',
  //       componentPosition: 'TOP',
  //       glassType: 'TEMPERED_8MM',
  //       widthMm: 780,
  //       heightMm: 1420,
  //       quantity: 1,
  //     },
  //     {
  //       id: 'glass-2',
  //       doorId: 'door-1',
  //       glassLabel: 'K-D1-B',
  //       componentPosition: 'BOTTOM',
  //       glassType: 'TEMPERED_8MM',
  //       widthMm: 780,
  //       heightMm: 1420,
  //       quantity: 1,
  //     },
  //   ])

  //   // await expect(
  //   //   service.submitGlassQc(
  //   //     'project-1',
  //   //     {
  //   //       doors: [
  //   //         {
  //   //           doorId: 'door-1',
  //   //           glasses: [{ glassItemId: 'glass-1', actualWidthMm: 780, actualHeightMm: 1420, isPassed: true }],
  //   //         },
  //   //       ],
  //   //     },
  //   //     'qc-user-1',
  //   //   ),
  //   // ).rejects.toThrow(BadRequestException)

  //   expect(tx.door.updateMany).not.toHaveBeenCalled()
  //   expect(tx.qcTicket.create).not.toHaveBeenCalled()
  // })

  it('moves to READY_TO_SHIP only after the latest frame and glass inspections pass', async () => {
    tx.project.findUnique.mockResolvedValue({
      id: 'project-1',
      code: 'PRJ-001',
      status: ProjectStatus.MANUFACTURING,
    })
    tx.qcTicket.findFirst.mockResolvedValueOnce({ isPassed: true }).mockResolvedValueOnce({ isPassed: true })
    tx.door.count.mockResolvedValue(0)
    tx.glassOrder.findUnique.mockResolvedValue({ status: GlassOrderStatus.DELIVERED })

    const result = await service.markReadyToShip('project-1', 'qc-user-1')

    expect(tx.project.updateMany).toHaveBeenCalledWith({
      where: { id: 'project-1', status: ProjectStatus.MANUFACTURING },
      data: { status: ProjectStatus.READY_TO_SHIP },
    })
    expect(result.project.status).toBe(ProjectStatus.READY_TO_SHIP)
  })

  it('returns active fabricators with availability based on projects still awaiting cutting QC', async () => {
    prisma.user.findMany.mockResolvedValue([
      {
        id: 'fabricator-1',
        fullName: 'Fabricator One',
        phone: '0900000000',
        role: UserRole.WORKSHOP_FABRICATOR,
        fabricationProjects: [
          {
            id: 'project-1',
            code: 'PRJ-001',
            name: 'Project One',
            clientName: 'Client One',
            status: ProjectStatus.PRODUCTION_CONFIRMED,
          },
        ],
      },
      {
        id: 'fabricator-2',
        fullName: 'Fabricator Two',
        phone: '0900000001',
        role: UserRole.WORKSHOP_FABRICATOR,
        fabricationProjects: [],
      },
    ])

    const result = await service.findAvailableFabricators()

    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { role: UserRole.WORKSHOP_FABRICATOR, isActive: true },
      }),
    )
    expect(result.map((worker) => worker.isAvailable)).toEqual([false, true])
  })

  it('returns active installers with availability based on projects in MANUFACTURING', async () => {
    prisma.user.findMany.mockResolvedValue([
      {
        id: 'installer-1',
        fullName: 'Installer One',
        phone: '0910000000',
        role: UserRole.ON_SITE_INSTALLER,
        installationProjects: [],
      },
    ])

    const result = await service.findAvailableInstallers()

    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { role: UserRole.ON_SITE_INSTALLER, isActive: true },
      }),
    )
    expect(result).toEqual([
      expect.objectContaining({
        id: 'installer-1',
        isAvailable: true,
        activeProjects: [],
      }),
    ])
  })

  describe('assignInstallers', () => {
    it('successfully assigns 1 installer', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.READY_TO_SHIP,
      })
      tx.user.findMany.mockResolvedValue([
        { id: 'installer-1', fullName: 'Nguyễn Văn A', phone: '0901', role: UserRole.ON_SITE_INSTALLER },
      ])
      tx.project.update.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.READY_TO_SHIP,
        assignedInstallers: [
          { id: 'installer-1', fullName: 'Nguyễn Văn A', phone: '0901', role: UserRole.ON_SITE_INSTALLER },
        ],
      })

      const result = await service.assignInstallers('project-1', { installerIds: ['installer-1'] }, 'shop-owner-1')

      expect(tx.project.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'project-1' },
          data: {
            assignedInstallers: {
              set: [{ id: 'installer-1' }],
            },
          },
        }),
      )
      expect(result.message).toBe('Đã phân công thợ lắp Nguyễn Văn A cho dự án')
      expect(result.project.assignedInstallers).toHaveLength(1)
    })

    it('successfully assigns a team of multiple installers (2 or more)', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.INSTALLING,
      })
      tx.user.findMany.mockResolvedValue([
        { id: 'installer-1', fullName: 'Nguyễn Văn A', phone: '0901', role: UserRole.ON_SITE_INSTALLER },
        { id: 'installer-2', fullName: 'Trần Văn B', phone: '0902', role: UserRole.ON_SITE_INSTALLER },
      ])
      tx.project.update.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.INSTALLING,
        assignedInstallers: [
          { id: 'installer-1', fullName: 'Nguyễn Văn A', phone: '0901', role: UserRole.ON_SITE_INSTALLER },
          { id: 'installer-2', fullName: 'Trần Văn B', phone: '0902', role: UserRole.ON_SITE_INSTALLER },
        ],
      })

      const result = await service.assignInstallers(
        'project-1',
        { installerIds: ['installer-1', 'installer-2'] },
        'shop-owner-1',
      )

      expect(tx.project.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'project-1' },
          data: {
            assignedInstallers: {
              set: [{ id: 'installer-1' }, { id: 'installer-2' }],
            },
          },
        }),
      )
      expect(result.message).toBe('Đã phân công nhóm 2 thợ lắp cho dự án')
      expect(result.project.assignedInstallers).toHaveLength(2)
    })

    it('rejects if project is not in MANUFACTURING, READY_TO_SHIP, or INSTALLING', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.SURVEYING,
      })

      await expect(
        service.assignInstallers('project-1', { installerIds: ['installer-1'] }, 'shop-owner-1'),
      ).rejects.toThrow(BadRequestException)
    })

    it('rejects if duplicate installer IDs are provided in DTO', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.MANUFACTURING,
      })

      await expect(
        service.assignInstallers('project-1', { installerIds: ['installer-1', 'installer-1'] }, 'shop-owner-1'),
      ).rejects.toThrow(BadRequestException)
    })

    it('rejects if an installer is not found or has wrong role', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.MANUFACTURING,
      })
      tx.user.findMany.mockResolvedValue([]) // No active installer found

      await expect(
        service.assignInstallers('project-1', { installerIds: ['installer-not-exist'] }, 'shop-owner-1'),
      ).rejects.toThrow(BadRequestException)
    })
  })

  describe('submitSiteQc (Luồng 4)', () => {
    const validCheckItems = {
      frameAndFixing: true,
      aestheticsAndJoints: true,
      operation: true,
      waterproofing: true,
    }

    it('rejects if project is not in INSTALLING status', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.MANUFACTURING,
        assignedInstallers: [],
      })

      await expect(
        service.submitSiteQc('project-1', 'door-1', 'inspector-1', {
          isPassed: true,
          checkItems: validCheckItems,
          evidenceKeys: ['projects/project-1/qc/on-site-installation/test.jpg'],
        }),
      ).rejects.toThrow(BadRequestException)
    })

    it('rejects if isPassed is true but a check item is false', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.INSTALLING,
        assignedInstallers: [],
      })
      tx.door.findUnique.mockResolvedValue({
        id: 'door-1',
        code: 'D-01',
        projectId: 'project-1',
        project: { id: 'project-1', code: 'PRJ-001' },
      })

      await expect(
        service.submitSiteQc('project-1', 'door-1', 'inspector-1', {
          isPassed: true,
          checkItems: { ...validCheckItems, waterproofing: false },
          evidenceKeys: ['projects/project-1/qc/on-site-installation/test.jpg'],
        }),
      ).rejects.toThrow(BadRequestException)
    })

    it('rejects if isPassed is false but failReason is missing', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.INSTALLING,
        assignedInstallers: [],
      })
      tx.door.findUnique.mockResolvedValue({
        id: 'door-1',
        code: 'D-01',
        projectId: 'project-1',
        project: { id: 'project-1', code: 'PRJ-001' },
      })

      await expect(
        service.submitSiteQc('project-1', 'door-1', 'inspector-1', {
          isPassed: false,
          checkItems: { ...validCheckItems, operation: false },
          evidenceKeys: ['projects/project-1/qc/on-site-installation/test.jpg'],
        }),
      ).rejects.toThrow(BadRequestException)
    })

    it('marks door PASSED and auto-transitions project to QC_PASSED when all doors pass', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.INSTALLING,
        assignedInstallers: [{ id: 'installer-1', fullName: 'Thợ lắp 1', phone: '0901' }],
      })
      tx.door.findUnique.mockResolvedValue({
        id: 'door-1',
        code: 'D-01',
        projectId: 'project-1',
        project: { id: 'project-1', code: 'PRJ-001' },
      })
      tx.door.count.mockResolvedValue(0) // 0 doors remaining not passed

      const result = await service.submitSiteQc('project-1', 'door-1', 'inspector-1', {
        isPassed: true,
        checkItems: validCheckItems,
        evidenceKeys: ['projects/project-1/qc/on-site-installation/test.jpg'],
      })

      expect(evidenceStorage.assertEvidenceKeys).toHaveBeenCalledWith(
        'project-1',
        QcEvidenceCategory.ON_SITE_INSTALLATION,
        ['projects/project-1/qc/on-site-installation/test.jpg'],
      )
      expect(tx.door.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'door-1' },
          data: expect.objectContaining({
            siteQcStatus: QcItemStatus.PASSED,
            siteQcCheckedById: 'inspector-1',
          }),
        }),
      )
      expect(tx.project.update).toHaveBeenCalledWith({
        where: { id: 'project-1' },
        data: { status: ProjectStatus.QC_PASSED },
      })
      expect(result.allDoorsSitePassed).toBe(true)
      expect(result.projectStatus).toBe(ProjectStatus.QC_PASSED)
    })

    it('marks door REJECTED and leaves project in INSTALLING', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.INSTALLING,
        assignedInstallers: [],
      })
      tx.door.findUnique.mockResolvedValue({
        id: 'door-1',
        code: 'D-01',
        projectId: 'project-1',
        project: { id: 'project-1', code: 'PRJ-001' },
      })
      tx.door.count.mockResolvedValue(1)

      const result = await service.submitSiteQc('project-1', 'door-1', 'inspector-1', {
        isPassed: false,
        failReason: 'Bản lề bị kẹt, đóng mở kêu cọt kẹt',
        checkItems: { ...validCheckItems, operation: false },
        evidenceKeys: ['projects/project-1/qc/on-site-installation/fail.jpg'],
      })

      expect(tx.door.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'door-1' },
          data: expect.objectContaining({
            siteQcStatus: QcItemStatus.REJECTED,
            siteQcFailReason: 'Bản lề bị kẹt, đóng mở kêu cọt kẹt',
          }),
        }),
      )
      expect(result.siteQcStatus).toBe(QcItemStatus.REJECTED)
      expect(result.allDoorsSitePassed).toBe(false)
      expect(result.projectStatus).toBe(ProjectStatus.INSTALLING)
    })
  })

  describe('getSiteStatus (Luồng 4)', () => {
    it('returns door site QC status and installer details', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.INSTALLING,
        assignedInstallers: [
          { id: 'inst-1', fullName: 'Installer One', phone: '0901', role: UserRole.ON_SITE_INSTALLER },
        ],
      })
      tx.door.findMany.mockResolvedValue([
        {
          id: 'door-1',
          code: 'D-01',
          doorType: 'SLIDING',
          system: 'Xingfa 93',
          rawWidth: 2000,
          rawHeight: 2200,
          frameQcStatus: QcItemStatus.PASSED,
          siteQcStatus: QcItemStatus.PASSED,
          siteQcCheckedAt: new Date(),
          siteQcCheckedById: 'qc-1',
          siteQcFailReason: null,
          handoverQcStatus: QcItemStatus.PENDING,
        },
        {
          id: 'door-2',
          code: 'D-02',
          doorType: 'CASEMENT',
          system: 'Xingfa 55',
          rawWidth: 900,
          rawHeight: 2200,
          frameQcStatus: QcItemStatus.PASSED,
          siteQcStatus: QcItemStatus.PENDING,
          siteQcCheckedAt: null,
          siteQcCheckedById: null,
          siteQcFailReason: null,
          handoverQcStatus: QcItemStatus.PENDING,
        },
      ])

      const result = await service.getSiteStatus('project-1')

      expect(result.project.code).toBe('PRJ-001')
      expect(result.summary.totalDoors).toBe(2)
      expect(result.summary.passedDoors).toBe(1)
      expect(result.summary.pendingDoors).toBe(1)
      expect(result.summary.allDoorsSitePassed).toBe(false)
      expect(result.assignedInstallers).toHaveLength(1)
    })
  })

  describe('getSiteQcHistory (Luồng 4)', () => {
    it('throws NotFoundException if project not found', async () => {
      tx.project.findUnique.mockResolvedValue(null)
      await expect(service.getSiteQcHistory('project-not-found')).rejects.toThrow(NotFoundException)
    })

    it('returns site QC inspection history with tickets, doors, and inspectors', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.INSTALLING,
        assignedInstallers: [
          { id: 'inst-1', fullName: 'Installer One', phone: '0901', role: UserRole.ON_SITE_INSTALLER },
        ],
      })
      tx.qcTicket.findMany.mockResolvedValue([
        {
          id: 'ticket-1',
          projectId: 'project-1',
          doorId: 'door-1',
          inspectorId: 'qc-1',
          stage: 'ON_SITE_INSPECTION',
          isPassed: true,
          failReason: null,
          checkItems: {
            frameAndFixing: true,
            aestheticsAndJoints: true,
            operation: true,
            waterproofing: true,
          },
          evidenceImages: ['projects/project-1/qc/on-site-installation/d1.jpg'],
          createdAt: new Date(),
          door: {
            id: 'door-1',
            code: 'D-01',
            doorType: 'SLIDING',
            system: 'Xingfa 93',
            rawWidth: 2000,
            rawHeight: 2200,
          },
          inspector: {
            id: 'qc-1',
            fullName: 'QC Inspector One',
            phone: '0909',
          },
        },
      ])

      const result = await service.getSiteQcHistory('project-1')

      expect(result.project.code).toBe('PRJ-001')
      expect(result.assignedInstallers).toHaveLength(1)
      expect(result.totalTickets).toBe(1)
      expect(result.qcTickets[0].door.code).toBe('D-01')
      expect(result.qcTickets[0].inspector.fullName).toBe('QC Inspector One')
    })
  })

  describe('submitHandoverQc (Luồng 5)', () => {
    it('throws NotFoundException if project not found', async () => {
      tx.project.findUnique.mockResolvedValue(null)
      await expect(
        service.submitHandoverQc('p-none', 'd-1', 'qc-1', {
          isPassed: true,
          checkItems: {
            protectiveFilmRemoved: true,
            cleanedAndPolished: true,
            accessoriesAndKeysComplete: true,
          },
          evidenceKeys: ['projects/p-none/qc/final-handover/clean.jpg'],
        }),
      ).rejects.toThrow(NotFoundException)
    })

    it('throws BadRequestException if project status is not allowed (e.g. SURVEYING)', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.SURVEYING,
        assignedInstallers: [],
      })
      await expect(
        service.submitHandoverQc('project-1', 'door-1', 'qc-1', {
          isPassed: true,
          checkItems: {
            protectiveFilmRemoved: true,
            cleanedAndPolished: true,
            accessoriesAndKeysComplete: true,
          },
          evidenceKeys: ['projects/project-1/qc/final-handover/clean.jpg'],
        }),
      ).rejects.toThrow(BadRequestException)
    })

    it('throws NotFoundException if door does not exist or belongs to another project', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.INSTALLING,
        assignedInstallers: [],
      })
      tx.door.findUnique.mockResolvedValue({
        id: 'door-2',
        projectId: 'project-other',
        code: 'D-02',
        siteQcStatus: QcItemStatus.PASSED,
      })

      await expect(
        service.submitHandoverQc('project-1', 'door-2', 'qc-1', {
          isPassed: true,
          checkItems: {
            protectiveFilmRemoved: true,
            cleanedAndPolished: true,
            accessoriesAndKeysComplete: true,
          },
          evidenceKeys: ['projects/project-1/qc/final-handover/clean.jpg'],
        }),
      ).rejects.toThrow(NotFoundException)
    })

    it('throws BadRequestException if door has not passed site QC (siteQcStatus !== PASSED)', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.INSTALLING,
        assignedInstallers: [],
      })
      tx.door.findUnique.mockResolvedValue({
        id: 'door-1',
        projectId: 'project-1',
        code: 'D-01',
        siteQcStatus: QcItemStatus.PENDING,
        project: { id: 'project-1', code: 'PRJ-001' },
      })

      await expect(
        service.submitHandoverQc('project-1', 'door-1', 'qc-1', {
          isPassed: true,
          checkItems: {
            protectiveFilmRemoved: true,
            cleanedAndPolished: true,
            accessoriesAndKeysComplete: true,
          },
          evidenceKeys: ['projects/project-1/qc/final-handover/clean.jpg'],
        }),
      ).rejects.toThrow(BadRequestException)
    })

    it('throws BadRequestException if isPassed = false but failReason is missing', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.INSTALLING,
        assignedInstallers: [],
      })
      tx.door.findUnique.mockResolvedValue({
        id: 'door-1',
        projectId: 'project-1',
        code: 'D-01',
        siteQcStatus: QcItemStatus.PASSED,
        project: { id: 'project-1', code: 'PRJ-001' },
      })

      await expect(
        service.submitHandoverQc('project-1', 'door-1', 'qc-1', {
          isPassed: false,
          checkItems: {
            protectiveFilmRemoved: true,
            cleanedAndPolished: false,
            accessoriesAndKeysComplete: true,
          },
          evidenceKeys: ['projects/project-1/qc/final-handover/dirty.jpg'],
          failReason: '   ',
        }),
      ).rejects.toThrow(BadRequestException)
    })

    it('throws BadRequestException if isPassed = true but some checkItems are false', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.INSTALLING,
        assignedInstallers: [],
      })
      tx.door.findUnique.mockResolvedValue({
        id: 'door-1',
        projectId: 'project-1',
        code: 'D-01',
        siteQcStatus: QcItemStatus.PASSED,
        project: { id: 'project-1', code: 'PRJ-001' },
      })

      await expect(
        service.submitHandoverQc('project-1', 'door-1', 'qc-1', {
          isPassed: true,
          checkItems: {
            protectiveFilmRemoved: true,
            cleanedAndPolished: false,
            accessoriesAndKeysComplete: true,
          },
          evidenceKeys: ['projects/project-1/qc/final-handover/clean.jpg'],
        }),
      ).rejects.toThrow(BadRequestException)
    })

    it('submits passed handover QC for door and returns allDoorsHandoverPassed = true if 0 remaining', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.INSTALLING,
        assignedInstallers: [{ id: 'inst-1', fullName: 'Installer One', phone: '0901' }],
      })
      tx.door.findUnique.mockResolvedValue({
        id: 'door-1',
        projectId: 'project-1',
        code: 'D-01',
        siteQcStatus: QcItemStatus.PASSED,
        project: { id: 'project-1', code: 'PRJ-001' },
      })
      evidenceStorage.assertEvidenceKeys.mockResolvedValue(undefined)
      tx.door.update.mockResolvedValue({ id: 'door-1', handoverQcStatus: QcItemStatus.PASSED })
      tx.qcTicket.create.mockResolvedValue({ id: 'ticket-handover-1' })
      tx.auditLog.create.mockResolvedValue({})
      tx.door.count.mockResolvedValue(0)

      const result = await service.submitHandoverQc('project-1', 'door-1', 'qc-1', {
        isPassed: true,
        checkItems: {
          protectiveFilmRemoved: true,
          cleanedAndPolished: true,
          accessoriesAndKeysComplete: true,
        },
        evidenceKeys: ['projects/project-1/qc/final-handover/clean.jpg'],
      })

      expect(result.handoverQcStatus).toBe(QcItemStatus.PASSED)
      expect(result.allDoorsHandoverPassed).toBe(true)
      expect(result.remainingDoorsNotPassed).toBe(0)
    })
  })

  describe('getHandoverStatus (Luồng 5)', () => {
    it('throws NotFoundException if project not found', async () => {
      tx.project.findUnique.mockResolvedValue(null)
      await expect(service.getHandoverStatus('not-found')).rejects.toThrow(NotFoundException)
    })

    it('returns handover status breakdown with readyForCompleteHandover flag', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.INSTALLING,
        assignedInstallers: [
          { id: 'inst-1', fullName: 'Installer One', phone: '0901', role: UserRole.ON_SITE_INSTALLER },
        ],
      })
      tx.door.findMany.mockResolvedValue([
        {
          id: 'door-1',
          code: 'D-01',
          doorType: 'SLIDING',
          system: 'Xingfa 93',
          rawWidth: 2000,
          rawHeight: 2200,
          siteQcStatus: QcItemStatus.PASSED,
          handoverQcStatus: QcItemStatus.PASSED,
          handoverQcCheckedAt: new Date(),
          handoverQcCheckedById: 'qc-1',
          handoverQcFailReason: null,
        },
        {
          id: 'door-2',
          code: 'D-02',
          doorType: 'CASEMENT',
          system: 'Xingfa 55',
          rawWidth: 900,
          rawHeight: 2200,
          siteQcStatus: QcItemStatus.PASSED,
          handoverQcStatus: QcItemStatus.PENDING,
          handoverQcCheckedAt: null,
          handoverQcCheckedById: null,
          handoverQcFailReason: null,
        },
      ])

      const result = await service.getHandoverStatus('project-1')

      expect(result.summary.totalDoors).toBe(2)
      expect(result.summary.sitePassedDoors).toBe(2)
      expect(result.summary.handoverPassedDoors).toBe(1)
      expect(result.summary.handoverPendingDoors).toBe(1)
      expect(result.summary.readyForCompleteHandover).toBe(false)
    })
  })

  describe('completeHandover (Luồng 5)', () => {
    it('throws NotFoundException if project not found', async () => {
      tx.project.findUnique.mockResolvedValue(null)
      await expect(service.completeHandover('not-found', 'owner-1')).rejects.toThrow(NotFoundException)
    })

    it('throws BadRequestException if project is already HANDED_OVER', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.HANDED_OVER,
        assignedInstallers: [],
      })
      await expect(service.completeHandover('project-1', 'owner-1')).rejects.toThrow(BadRequestException)
    })

    it('throws BadRequestException if project has 0 doors', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.QC_PASSED,
        assignedInstallers: [],
      })
      tx.door.count.mockResolvedValue(0)
      await expect(service.completeHandover('project-1', 'owner-1')).rejects.toThrow(BadRequestException)
    })

    it('throws BadRequestException if not all doors have passed handover QC', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.INSTALLING,
        assignedInstallers: [],
      })
      tx.door.count.mockResolvedValue(2)
      tx.door.findMany.mockResolvedValue([{ id: 'door-2', code: 'D-02', handoverQcStatus: QcItemStatus.PENDING }])

      await expect(service.completeHandover('project-1', 'owner-1')).rejects.toThrow(BadRequestException)
    })

    it('successfully transitions project status to HANDED_OVER when 100% doors passed handover QC', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.QC_PASSED,
        assignedInstallers: [{ id: 'inst-1', fullName: 'Installer One', phone: '0901' }],
      })
      tx.door.count.mockResolvedValue(2)
      tx.door.findMany.mockResolvedValue([]) // 0 doors not passed
      tx.project.update.mockResolvedValue({
        id: 'project-1',
        code: 'PRJ-001',
        status: ProjectStatus.HANDED_OVER,
      })
      tx.auditLog.create.mockResolvedValue({})

      const result = await service.completeHandover('project-1', 'owner-1', {
        note: 'Bàn giao sạch sẽ, đúng tiến độ',
      })

      expect(result.project.status).toBe(ProjectStatus.HANDED_OVER)
      expect(result.message).toContain('HANDED_OVER')
    })
  })

  describe('getQcOverview (Dashboard QC)', () => {
    it('returns grouped projects and summary counts', async () => {
      tx.project.findMany.mockResolvedValue([
        {
          id: 'p-1',
          code: 'PRJ-001',
          name: 'Biệt thự A',
          status: ProjectStatus.MANUFACTURING,
          clientName: 'Khách 1',
          clientPhone: '0901',
          clientAddress: '123 Đường A',
          updatedAt: new Date(),
          assignedFabricator: { id: 'fab-1', fullName: 'Thợ cắt', phone: '0902' },
          assignedInstallers: [{ id: 'inst-1', fullName: 'Thợ lắp', phone: '0903' }],
          doors: [
            {
              id: 'd-1',
              code: 'D1',
              frameQcStatus: QcItemStatus.PASSED,
              siteQcStatus: QcItemStatus.PENDING,
              handoverQcStatus: QcItemStatus.PENDING,
            },
          ],
          cutItems: [{ id: 'cut-1', isCut: true, qcStatus: QcItemStatus.PASSED }],
          glassOrder: {
            id: 'go-1',
            status: GlassOrderStatus.ORDERED,
            items: [{ id: 'gi-1', status: GlassOrderStatus.DELIVERED }],
          },
          qcTickets: [
            {
              id: 'qc-1',
              stage: 'CUTTING_INSPECTION',
              isPassed: true,
              failReason: null,
              createdAt: new Date(),
              inspector: { id: 'qc-u1', fullName: 'QC 1', phone: '0904' },
              door: null,
            },
          ],
        },
      ])

      tx.doorCutItem.findMany.mockResolvedValue([
        { id: 'cut-1', projectId: 'p-1', isCut: true, qcStatus: QcItemStatus.PASSED },
      ])
      tx.doorGlassItem.findMany.mockResolvedValue([
        { id: 'gi-1', projectId: 'p-1', status: GlassOrderStatus.DELIVERED },
      ])
      tx.project.groupBy.mockResolvedValue([
        { status: ProjectStatus.MANUFACTURING, _count: { id: 1 } },
        { status: ProjectStatus.PRODUCTION_CONFIRMED, _count: { id: 2 } },
        { status: ProjectStatus.HANDED_OVER, _count: { id: 3 } },
      ])

      const result = await service.getQcOverview({ tab: QcOverviewTab.ALL })

      expect(result.summary.total).toBe(6)
      expect(result.summary.inProgressCount).toBe(1)
      expect(result.summary.upcomingCount).toBe(2)
      expect(result.summary.completedCount).toBe(3)
      expect(result.projects).toHaveLength(1)
      expect(result.projects[0].group).toBe('in_progress')
      expect(result.projects[0].qcProgress.cutting.isFullyPassed).toBe(true)
      expect(result.projects[0].qcProgress.frame.isFullyPassed).toBe(true)
      expect(result.projects[0].qcProgress.glass.isFullyDelivered).toBe(true)
      expect(result.projects[0].latestQcTicket?.inspector?.fullName).toBe('QC 1')
    })
  })
})
