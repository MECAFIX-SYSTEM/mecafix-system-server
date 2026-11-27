/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import { BadRequestException } from '@nestjs/common'
import { ExpenseType, ProjectStatus, TaskStatus, UserRole } from '@prisma/client'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { ProjectsService } from '../projects.service'
import { QcEvidenceStorageService } from '../../qc/qc-evidence-storage.service'
import { Decimal } from '@prisma/client/runtime/client'

const mockAsync = () => jest.fn<(...args: unknown[]) => Promise<unknown>>()

describe('ProjectsService Expense, Handover Settlement, Cancel & Safeguard', () => {
  const tx = {
    project: {
      findUnique: mockAsync(),
      findMany: mockAsync(),
      update: mockAsync(),
      delete: mockAsync(),
    },
    projectExpense: {
      create: mockAsync(),
      findUnique: mockAsync(),
      findMany: mockAsync(),
      update: mockAsync(),
      delete: mockAsync(),
    },
    door: {
      count: mockAsync(),
      findMany: mockAsync(),
    },
    task: {
      updateMany: mockAsync(),
    },
    auditLog: {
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
    upload: jest.fn<(...args: unknown[]) => Promise<{ key: string; url?: string }>>().mockResolvedValue({
      key: 'evidence-key-123',
    }),
    createDownloadUrl: jest
      .fn<(...args: unknown[]) => Promise<string>>()
      .mockResolvedValue('https://storage.example.com/test.jpg'),
  }

  const service = new ProjectsService(
    prisma as unknown as PrismaService,
    evidenceStorage as unknown as QcEvidenceStorageService,
  )

  beforeEach(() => {
    jest.clearAllMocks()
    tx.auditLog.create.mockResolvedValue({ id: 'audit-1' })
  })

  describe('Project Expenses', () => {
    it('creates expense with default WORKSHOP payer when worker creates it', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'proj-1',
        code: 'PRJ-001',
        status: ProjectStatus.QC_PASSED,
      })
      tx.projectExpense.create.mockImplementation((args: any) =>
        Promise.resolve({
          id: 'exp-1',
          ...args.data,
          createdBy: { id: 'worker-1', fullName: 'Thợ Lắp Đặt', role: UserRole.ON_SITE_INSTALLER },
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      )

      const result = await service.createExpense(
        'proj-1',
        { title: 'Mua ốc vít', amount: 50000, payer: 'CLIENT' },
        'worker-1',
        UserRole.ON_SITE_INSTALLER,
      )

      expect(result.payer).toBe('WORKSHOP')
      expect(result.amount).toBe(50000)
    })

    it('allows SHOP_OWNER to create expense with CLIENT payer', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'proj-1',
        code: 'PRJ-001',
        status: ProjectStatus.QC_PASSED,
      })
      tx.projectExpense.create.mockImplementation((args: any) =>
        Promise.resolve({
          id: 'exp-2',
          ...args.data,
          createdBy: { id: 'owner-1', fullName: 'Chủ Xưởng', role: UserRole.SHOP_OWNER },
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      )

      const result = await service.createExpense(
        'proj-1',
        { title: 'Khách yêu cầu thêm phào nhôm', amount: 300000, payer: 'CLIENT' },
        'owner-1',
        UserRole.SHOP_OWNER,
      )

      expect(result.payer).toBe('CLIENT')
      expect(result.amount).toBe(300000)
    })

    it('rejects creating expense if project is HANDED_OVER or CANCELLED', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'proj-1',
        code: 'PRJ-001',
        status: ProjectStatus.HANDED_OVER,
      })

      await expect(
        service.createExpense('proj-1', { title: 'Phát sinh muộn', amount: 100000 }, 'owner-1', UserRole.SHOP_OWNER),
      ).rejects.toThrow(BadRequestException)
    })

    it('findExpenses calculates summary correctly', async () => {
      tx.project.findUnique.mockResolvedValue({ id: 'proj-1' })
      tx.projectExpense.findMany.mockResolvedValue([
        {
          id: 'exp-1',
          projectId: 'proj-1',
          title: 'Vít nở',
          amount: new Decimal(100000),
          type: ExpenseType.INCIDENTAL,
          payer: 'WORKSHOP',
          evidenceKey: null,
          createdBy: { id: 'w-1', fullName: 'Thợ', role: UserRole.ON_SITE_INSTALLER },
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: 'exp-2',
          projectId: 'proj-1',
          title: 'Khách đặt thêm phụ kiện',
          amount: new Decimal(250000),
          type: ExpenseType.ADDITIONAL_MATERIALS,
          payer: 'CLIENT',
          evidenceKey: 'bill.jpg',
          createdBy: { id: 'o-1', fullName: 'Chủ xưởng', role: UserRole.SHOP_OWNER },
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ])

      const result = await service.findExpenses('proj-1')

      expect(result.summary.totalExpenses).toBe(350000)
      expect(result.summary.workshopPayTotal).toBe(100000)
      expect(result.summary.clientPayTotal).toBe(250000)
      expect(result.items).toHaveLength(2)
      expect(result.items[1].evidenceUrl).toBe('https://storage.example.com/test.jpg')
    })

    it('blocks updating or deleting expense when project is CANCELLED or HANDED_OVER', async () => {
      tx.project.findUnique.mockResolvedValue({ id: 'proj-1', status: ProjectStatus.CANCELLED })

      await expect(service.updateExpense('proj-1', 'exp-1', { title: 'Sửa' }, 'owner-1')).rejects.toThrow(
        BadRequestException,
      )

      await expect(service.deleteExpense('proj-1', 'exp-1', 'owner-1')).rejects.toThrow(BadRequestException)
    })
  })

  describe('Handover Settlement & Complete Handover', () => {
    it('calculates final settlement and hides profit for QC_INSPECTOR', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'proj-1',
        code: 'PRJ-001',
        name: 'Nhà phố A',
        status: ProjectStatus.INSTALLING,
        totalQuoted: new Decimal(10000000),
        depositPaid: new Decimal(3000000),
        materialCost: new Decimal(4000000),
        laborCost: new Decimal(2000000),
      })
      tx.projectExpense.findMany.mockResolvedValue([
        { amount: new Decimal(500000), payer: 'CLIENT' },
        { amount: new Decimal(200000), payer: 'WORKSHOP' },
      ])

      const result = await service.getHandoverSettlement('proj-1', UserRole.QC_INSPECTOR)

      // totalQuoted (10m) - depositPaid (3m) + clientExtra (500k) = 7.5m
      expect(result.finalReceivableAmount).toBe(7500000)
      expect(result.totalQuoted).toBe(10000000)
      expect(result.depositPaid).toBe(3000000)
      expect(result.clientExtraExpenses).toBe(500000)
      expect((result as any).estimatedProfit).toBeUndefined()
      expect((result as any).materialCost).toBeUndefined()
    })

    it('returns profit and cost breakdown for SHOP_OWNER', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'proj-1',
        code: 'PRJ-001',
        name: 'Nhà phố A',
        status: ProjectStatus.INSTALLING,
        totalQuoted: new Decimal(10000000),
        depositPaid: new Decimal(3000000),
        materialCost: new Decimal(4000000),
        laborCost: new Decimal(2000000),
      })
      tx.projectExpense.findMany.mockResolvedValue([
        { amount: new Decimal(500000), payer: 'CLIENT' },
        { amount: new Decimal(200000), payer: 'WORKSHOP' },
      ])

      const result = await service.getHandoverSettlement('proj-1', UserRole.SHOP_OWNER)

      expect(result.finalReceivableAmount).toBe(7500000)
      expect(result.materialCost).toBe(4000000)
      expect(result.laborCost).toBe(2000000)
      expect(result.workshopExpenses).toBe(200000)
      // totalRevenue (10.5m) - (material 4m + labor 2m + workshopExp 200k) = 4.3m
      expect(result.estimatedProfit).toBe(4300000)
    })

    it('completeHandover transitions from QC_PASSED to HANDED_OVER when all doors passed', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'proj-1',
        code: 'PRJ-001',
        status: ProjectStatus.QC_PASSED,
        assignedInstallers: [],
      })
      tx.door.count.mockResolvedValue(3)
      tx.door.findMany.mockResolvedValue([]) // 0 doors unpassed
      tx.project.update.mockResolvedValue({
        id: 'proj-1',
        code: 'PRJ-001',
        status: ProjectStatus.HANDED_OVER,
      })

      // file là optional — không truyền cũng được
      const res = await service.completeHandover('proj-1', 'owner-1', { note: 'Bàn giao tốt' })

      expect(res.project.status).toBe(ProjectStatus.HANDED_OVER)
      expect(tx.project.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'proj-1' },
          data: expect.objectContaining({
            status: ProjectStatus.HANDED_OVER,
          }),
        }),
      )
    })

    it('getHandoverSettlement returns finalReceivableAmount as 0 when project is HANDED_OVER', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'proj-1',
        code: 'PRJ-001',
        name: 'Dự án đã bàn giao',
        status: ProjectStatus.HANDED_OVER,
        totalQuoted: new Decimal(10000000),
        depositPaid: new Decimal(10000000),
        materialCost: new Decimal(4000000),
        laborCost: new Decimal(2000000),
        finalPaymentEvidenceKey: 'evidence-key-123',
        finalPaymentReceivedAt: new Date(),
      })
      tx.projectExpense.findMany.mockResolvedValue([])

      const result = await service.getHandoverSettlement('proj-1', UserRole.SHOP_OWNER)
      expect(result.finalReceivableAmount).toBe(0)
    })
  })

  describe('Cancel Project & Safeguard', () => {
    it('cancels project with 0 refund when client loses deposit, closes open tasks and skips file requirement', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'proj-1',
        code: 'PRJ-001',
        name: 'Dự án hủy',
        status: ProjectStatus.MANUFACTURING,
        depositPaid: new Decimal(5000000),
        customerConfirmationPendingDepositPaid: null,
      })
      tx.task.updateMany.mockResolvedValue({ count: 4 })
      tx.project.update.mockResolvedValue({
        id: 'proj-1',
        status: ProjectStatus.CANCELLED,
        refundAmount: new Decimal(0),
        cancelReason: 'Khách đổi ý bỏ cọc',
      })

      const result = await service.cancelProject(
        'proj-1',
        { refundAmount: 0, cancelReason: 'Khách đổi ý bỏ cọc' },
        'owner-1',
      )

      expect(result.project.status).toBe(ProjectStatus.CANCELLED)
      expect(tx.task.updateMany).toHaveBeenCalledWith({
        where: {
          projectId: 'proj-1',
          status: { in: [TaskStatus.TODO, TaskStatus.IN_PROGRESS, TaskStatus.REWORK] },
        },
        data: {
          status: TaskStatus.DONE,
        },
      })
    })

    it('requires evidence file when refundAmount > 0 and rejects refund exceeding depositPaid', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'proj-1',
        code: 'PRJ-001',
        status: ProjectStatus.MANUFACTURING,
        depositPaid: new Decimal(3000000),
        customerConfirmationPendingDepositPaid: null,
      })

      // Refund exceeds depositPaid -> reject
      await expect(
        service.cancelProject('proj-1', { refundAmount: 4000000, cancelReason: 'Hoàn thừa cọc' }, 'owner-1'),
      ).rejects.toThrow(BadRequestException)

      // Refund > 0 without evidence file -> reject
      await expect(
        service.cancelProject('proj-1', { refundAmount: 1500000, cancelReason: 'Hoàn 50% cọc' }, 'owner-1'),
      ).rejects.toThrow(BadRequestException)
    })

    it('blocks remove() if depositPaid > 0 or pending deposit exists', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'proj-1',
        code: 'PRJ-001',
        depositPaid: new Decimal(1000000),
        customerConfirmationPendingDepositPaid: null,
        status: ProjectStatus.SURVEYING,
        doors: [],
      })

      await expect(service.remove('proj-1', 'owner-1')).rejects.toThrow(BadRequestException)

      tx.project.findUnique.mockResolvedValue({
        id: 'proj-1',
        code: 'PRJ-001',
        depositPaid: new Decimal(0),
        customerConfirmationPendingDepositPaid: new Decimal(500000),
        status: ProjectStatus.SURVEYING,
        doors: [],
      })

      await expect(service.remove('proj-1', 'owner-1')).rejects.toThrow(BadRequestException)
    })

    it.each([ProjectStatus.PENDING, ProjectStatus.SURVEYING])(
      'allows remove() when project status is %s and no deposit exists',
      async (status) => {
        tx.project.findUnique.mockResolvedValue({
          id: 'proj-1',
          code: 'PRJ-001',
          name: 'Công trình mới',
          depositPaid: new Decimal(0),
          customerConfirmationPendingDepositPaid: null,
          status,
          doors: [],
        })
        tx.project.delete.mockResolvedValue({ id: 'proj-1' })

        const res = await service.remove('proj-1', 'owner-1')

        expect(res.message).toContain('PRJ-001')
        expect(tx.project.delete).toHaveBeenCalledWith({ where: { id: 'proj-1' } })
      },
    )

    it('blocks remove() when project status is past SURVEYING (e.g. QUOTED)', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'proj-1',
        code: 'PRJ-001',
        depositPaid: new Decimal(0),
        customerConfirmationPendingDepositPaid: null,
        status: ProjectStatus.QUOTED,
        doors: [],
      })

      await expect(service.remove('proj-1', 'owner-1')).rejects.toThrow(BadRequestException)
    })
  })
})
