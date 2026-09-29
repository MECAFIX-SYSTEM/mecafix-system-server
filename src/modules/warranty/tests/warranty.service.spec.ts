import { Test, TestingModule } from '@nestjs/testing'
import { WarrantyService } from '../warranty.service'
import { PrismaService } from '../../../database/prisma.service'
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { ProjectStatus, TaskStatus, TaskType } from '@prisma/client'
import { describe, it, expect, beforeEach, jest } from '@jest/globals'

describe('WarrantyService', () => {
  let service: WarrantyService

  const mockPrisma = {
    project: {
      findUnique: jest.fn() as any,
    },
    door: {
      findFirst: jest.fn() as any,
    },
    user: {
      findUnique: jest.fn() as any,
    },
    task: {
      create: jest.fn() as any,
      findMany: jest.fn() as any,
      findUnique: jest.fn() as any,
      update: jest.fn() as any,
    },
    auditLog: {
      create: jest.fn() as any,
    },
  }

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WarrantyService,
        {
          provide: PrismaService,
          useValue: mockPrisma,
        },
      ],
    }).compile()

    service = module.get<WarrantyService>(WarrantyService)
    jest.clearAllMocks()
  })

  describe('createWarrantyTicket', () => {
    const dto = {
      doorId: 'door-1',
      assignedToId: 'worker-1',
      issueDescription: 'Cửa xệ cánh cọ nền',
    }

    it('nên ném NotFoundException nếu Project không tồn tại', async () => {
      mockPrisma.project.findUnique.mockResolvedValue(null)

      await expect(service.createWarrantyTicket('prj-invalid', dto, 'owner-1')).rejects.toThrow(NotFoundException)
    })

    it('nên chặn tạo bảo hành nếu dự án chưa đạt từ QC_PASSED trở lên', async () => {
      mockPrisma.project.findUnique.mockResolvedValue({
        id: 'prj-1',
        status: ProjectStatus.INSTALLING,
      })

      await expect(service.createWarrantyTicket('prj-1', dto, 'owner-1')).rejects.toThrow(BadRequestException)
    })

    it('nên chặn nếu bộ cửa không thuộc công trình này', async () => {
      mockPrisma.project.findUnique.mockResolvedValue({
        id: 'prj-1',
        status: ProjectStatus.QC_PASSED,
      })
      mockPrisma.door.findFirst.mockResolvedValue(null)

      await expect(service.createWarrantyTicket('prj-1', dto, 'owner-1')).rejects.toThrow(NotFoundException)
    })

    it('nên tạo Task bảo hành thành công khi thỏa mãn điều kiện', async () => {
      mockPrisma.project.findUnique.mockResolvedValue({
        id: 'prj-1',
        status: ProjectStatus.HANDED_OVER,
      })
      mockPrisma.door.findFirst.mockResolvedValue({ id: 'door-1', code: 'D1' })
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 'worker-1',
        fullName: 'Hoàng Thợ Lắp Đặt',
        isActive: true,
      })
      mockPrisma.task.create.mockResolvedValue({
        id: 'task-warranty-1',
        taskType: TaskType.WARRANTY_REPAIR,
        status: TaskStatus.TODO,
        door: { code: 'D1' },
        assignedTo: { fullName: 'Hoàng Thợ Lắp Đặt' },
      })
      mockPrisma.auditLog.create.mockResolvedValue({ id: 'log-1' })

      const result = await service.createWarrantyTicket('prj-1', dto, 'owner-1')

      expect(mockPrisma.task.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            taskType: TaskType.WARRANTY_REPAIR,
            status: TaskStatus.TODO,
            doorId: 'door-1',
            assignedToId: 'worker-1',
          }),
        }),
      )
      expect(result.warrantyTask.id).toBe('task-warranty-1')
    })
  })

  describe('resolveWarrantyTicket', () => {
    const resolveDto = {
      resolutionImages: ['https://s3/resolved.jpg'],
      resolutionNote: 'Đã siết lại bản lề',
    }

    it('nên ném ForbiddenException nếu thợ khác cố tình bấm hoàn thành', async () => {
      mockPrisma.task.findUnique.mockResolvedValue({
        id: 'task-1',
        assignedToId: 'worker-assigned',
        taskType: TaskType.WARRANTY_REPAIR,
        status: TaskStatus.TODO,
      })

      await expect(service.resolveWarrantyTicket('task-1', resolveDto, 'worker-intruder')).rejects.toThrow(
        ForbiddenException,
      )
    })

    it('nên chuyển trạng thái Task sang DONE và lưu ảnh minh chứng', async () => {
      mockPrisma.task.findUnique.mockResolvedValue({
        id: 'task-1',
        assignedToId: 'worker-1',
        taskType: TaskType.WARRANTY_REPAIR,
        status: TaskStatus.TODO,
        targetQuota: 1,
        progressImages: [],
        project: { id: 'prj-1' },
        door: { code: 'D1' },
      })
      mockPrisma.task.update.mockResolvedValue({
        id: 'task-1',
        status: TaskStatus.DONE,
      })
      mockPrisma.auditLog.create.mockResolvedValue({ id: 'log-1' })

      const result = await service.resolveWarrantyTicket('task-1', resolveDto, 'worker-1')

      expect(mockPrisma.task.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'task-1' },
          data: expect.objectContaining({
            status: TaskStatus.DONE,
            progressImages: ['https://s3/resolved.jpg'],
          }),
        }),
      )
      expect(result.task.status).toBe(TaskStatus.DONE)
    })
  })
})
