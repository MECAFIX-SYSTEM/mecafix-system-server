import { Test, TestingModule } from '@nestjs/testing'
import { getModelToken } from '@nestjs/mongoose'
import { UserRole } from '@prisma/client'
import { NotificationsService } from '../notifications.service'
import { NotificationsGateway } from '../notifications.gateway'
import { PrismaService } from '../../../database/prisma.service'
import { Notification, NotificationType } from '../schemas/notification.schema'

describe('NotificationsService', () => {
  let service: NotificationsService

  const mockNotificationModel = {
    create: jest.fn().mockImplementation((dto: Record<string, unknown>) =>
      Promise.resolve({
        _id: 'noti-mongo-id',
        ...dto,
        toObject: (): Record<string, unknown> => ({ _id: 'noti-mongo-id', ...dto }),
      }),
    ),
    insertMany: jest.fn().mockImplementation((docs: Array<Record<string, unknown>>) =>
      Promise.resolve(
        docs.map((doc, idx: number) => ({
          _id: `noti-mongo-${idx}`,
          ...doc,
          toObject: (): Record<string, unknown> => ({ _id: `noti-mongo-${idx}`, ...doc }),
        })),
      ),
    ),
    find: jest.fn(),
    countDocuments: jest.fn(),
    findByIdAndUpdate: jest.fn(),
    updateMany: jest.fn(),
  }

  const mockGateway = {
    emitToUser: jest.fn(),
    emitToRole: jest.fn(),
    broadcast: jest.fn(),
  }

  const mockPrisma = {
    user: {
      findMany: jest.fn(),
    },
  }

  beforeEach(async () => {
    jest.clearAllMocks()

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsService,
        {
          provide: getModelToken(Notification.name),
          useValue: mockNotificationModel,
        },
        {
          provide: NotificationsGateway,
          useValue: mockGateway,
        },
        {
          provide: PrismaService,
          useValue: mockPrisma,
        },
      ],
    }).compile()

    service = module.get<NotificationsService>(NotificationsService)
  })

  it('should be defined', () => {
    expect(service).toBeDefined()
  })

  it('sendToUser creates mongo doc and sends to gateway', async () => {
    const result = await service.sendToUser('user-1', {
      title: 'Test Title',
      content: 'Test Content',
      type: NotificationType.GENERAL,
    })

    expect(mockNotificationModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        title: 'Test Title',
        content: 'Test Content',
        type: NotificationType.GENERAL,
      }),
    )
    expect(mockGateway.emitToUser).toHaveBeenCalledWith('user-1', result)
  })

  it('sendToRoles queries users with roles and sends noti to each', async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      { id: 'owner-1', role: UserRole.SHOP_OWNER },
      { id: 'owner-2', role: UserRole.SHOP_OWNER },
    ])

    await service.sendToRoles([UserRole.SHOP_OWNER], {
      title: 'Alert',
      content: 'Owner Alert',
      type: NotificationType.STATUS_CHANGED,
    })

    expect(mockPrisma.user.findMany).toHaveBeenCalledWith({
      where: { role: { in: [UserRole.SHOP_OWNER] }, isActive: true },
      select: { id: true },
    })
    expect(mockNotificationModel.insertMany).toHaveBeenCalled()
  })

  it('notifyProjectAssigned sends notification to assigned user', async () => {
    await service.notifyProjectAssigned({
      projectCode: 'PRJ-101',
      projectId: 'p-1',
      userId: 'user-fabricator',
      role: UserRole.WORKSHOP_FABRICATOR,
    })

    expect(mockNotificationModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-fabricator',
        type: NotificationType.PROJECT_ASSIGNED,
        referenceId: 'p-1',
      }),
    )
    expect(mockGateway.emitToUser).toHaveBeenCalledWith('user-fabricator', expect.anything())
  })

  it('notifyCuttingCompleted notifies QC and Shop Owner', async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      { id: 'qc-1', role: UserRole.QC_INSPECTOR },
      { id: 'owner-1', role: UserRole.SHOP_OWNER },
    ])

    await service.notifyCuttingCompleted('PRJ-101', 'p-1')

    expect(mockPrisma.user.findMany).toHaveBeenCalledWith({
      where: {
        isActive: true,
        role: { in: [UserRole.QC_INSPECTOR, UserRole.SHOP_OWNER] },
      },
      select: { id: true },
    })
  })

  it('notifyDoorFrameAssembled attaches metadata with projectId, doorId and stage', async () => {
    mockPrisma.user.findMany.mockResolvedValue([{ id: 'qc-1', role: UserRole.QC_INSPECTOR }])

    await service.notifyDoorFrameAssembled({
      projectCode: 'PRJ-101',
      doorCode: 'D01',
      doorId: 'door-123',
      projectId: 'proj-456',
    })

    const [insertedDocs] = mockNotificationModel.insertMany.mock.calls[0] as [
      Array<{ type: string; referenceId: string; metadata?: Record<string, unknown> }>,
    ]
    expect(insertedDocs[0].type).toBe(NotificationType.FRAME_ASSEMBLED)
    expect(insertedDocs[0].referenceId).toBe('door-123')
    expect(insertedDocs[0].metadata).toMatchObject({
      projectId: 'proj-456',
      doorId: 'door-123',
      doorCode: 'D01',
      stage: 'FRAME_INSTALLATION_INSPECTION',
      stageKind: 'frame',
    })
  })

  it('notifyDoorFrameQcResult attaches metadata with projectId and qc result', async () => {
    mockPrisma.user.findMany.mockResolvedValue([{ id: 'owner-1', role: UserRole.SHOP_OWNER }])

    await service.notifyDoorFrameQcResult({
      isPassed: true,
      projectCode: 'PRJ-101',
      projectId: 'proj-456',
      doorCode: 'D01',
      doorId: 'door-123',
    })

    const [insertedDocs] = mockNotificationModel.insertMany.mock.calls[0] as [
      Array<{ type: string; metadata?: Record<string, unknown> }>,
    ]
    expect(insertedDocs[0].type).toBe(NotificationType.QC_PASSED)
    expect(insertedDocs[0].metadata).toMatchObject({
      projectId: 'proj-456',
      doorId: 'door-123',
      isPassed: true,
      stageKind: 'frame',
    })
  })

  it('notifyProjectStatusChanged to INSTALLING notifies SHOP_OWNER, installer and QC_INSPECTOR', async () => {
    mockPrisma.user.findMany.mockImplementation(({ where }: { where: { role?: UserRole | { in: UserRole[] } } }) => {
      if (Array.isArray((where?.role as { in: UserRole[] })?.in)) {
        const roles = (where.role as { in: UserRole[] }).in
        if (roles.includes(UserRole.SHOP_OWNER)) return Promise.resolve([{ id: 'owner-1', role: UserRole.SHOP_OWNER }])
        if (roles.includes(UserRole.QC_INSPECTOR)) return Promise.resolve([{ id: 'qc-1', role: UserRole.QC_INSPECTOR }])
      }
      return Promise.resolve([])
    })

    await service.notifyProjectStatusChanged({
      projectCode: 'PRJ-101',
      projectId: 'proj-456',
      nextStatus: 'INSTALLING',
      installerIds: ['installer-1'],
    })

    expect(mockNotificationModel.create).toHaveBeenCalled()
    expect(mockGateway.emitToUser).toHaveBeenCalledWith('installer-1', expect.anything())
  })

  it('notifySiteQcResult with allDoorsPassed notifies SHOP_OWNER and installers of full completion', async () => {
    mockPrisma.user.findMany.mockResolvedValue([{ id: 'owner-1', role: UserRole.SHOP_OWNER }])

    await service.notifySiteQcResult({
      isPassed: true,
      projectCode: 'PRJ-101',
      projectId: 'proj-456',
      doorCode: 'D01',
      doorId: 'door-123',
      installerIds: ['installer-1'],
      allDoorsPassed: true,
    })

    expect(mockGateway.emitToUser).toHaveBeenCalledWith('installer-1', expect.anything())
  })
})
