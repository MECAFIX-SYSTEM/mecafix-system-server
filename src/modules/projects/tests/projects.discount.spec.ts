import { BadRequestException, NotFoundException } from '@nestjs/common'
import { DiscountType, ProjectStatus, SurveyQcStatus } from '@prisma/client'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { QcEvidenceStorageService } from '../../qc/qc-evidence-storage.service'
import { ProjectsService } from '../projects.service'

const asyncMock = () => jest.fn<(...args: unknown[]) => Promise<unknown>>()

describe('ProjectsService - Discount & Promotion Management', () => {
  const tx = {
    project: {
      findUnique: asyncMock(),
      update: asyncMock(),
    },
    auditLog: {
      create: asyncMock(),
    },
  }
  const prisma = {
    $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    project: {
      count: asyncMock(),
      findMany: asyncMock(),
    },
  }
  const evidenceStorage = {
    assertEvidenceKeys: jest.fn<(...args: unknown[]) => Promise<void>>().mockResolvedValue(undefined),
  }
  const service = new ProjectsService(
    prisma as unknown as PrismaService,
    evidenceStorage as unknown as QcEvidenceStorageService,
  )

  const mockApprovedDoor = {
    rawWidth: 2000,
    rawHeight: 2000,
    componentMeasurements: [],
    quantity: 1,
    surveyQcStatus: SurveyQcStatus.APPROVED,
    variantRule: null,
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  describe('applyDiscount', () => {
    it('successfully applies percentage discount (e.g. 5%)', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'prj-1',
        code: 'PRJ-2026-001',
        status: ProjectStatus.QUOTED,
        unitPricePerM2: 2500000,
        subtotalQuoted: 10000000,
        totalQuoted: 10000000,
        doors: [mockApprovedDoor],
      })
      tx.project.update.mockResolvedValue({
        id: 'prj-1',
        code: 'PRJ-2026-001',
        subtotalQuoted: 10000000,
        discountType: DiscountType.PERCENTAGE,
        discountValue: 5,
        discountAmount: 500000,
        discountReason: 'Khách hàng thân thiết',
        discountNote: 'Chủ xưởng duyệt',
        discountAppliedAt: new Date(),
        totalQuoted: 9500000,
        unitPricePerM2: 4108997,
        totalAreaM2: 2.312,
      })
      tx.auditLog.create.mockResolvedValue({ id: 'audit-1' })

      const result = await service.applyDiscount(
        'prj-1',
        {
          discountType: DiscountType.PERCENTAGE,
          discountValue: 5,
          discountReason: 'Khách hàng thân thiết',
          discountNote: 'Chủ xưởng duyệt',
        },
        'owner-uuid',
      )

      expect(result.message).toContain('Đã áp dụng khuyến mãi thành công')
      expect(result.project.discountAmount).toBe(500000)
      expect(result.project.totalQuoted).toBe(9500000)
      expect(tx.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'APPLY_PROJECT_DISCOUNT',
            userId: 'owner-uuid',
          }),
        }),
      )
    })

    it('successfully applies fixed amount discount (e.g. 1.000.000 VNĐ)', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'prj-1',
        code: 'PRJ-2026-001',
        status: ProjectStatus.QUOTED,
        unitPricePerM2: 2500000,
        subtotalQuoted: 10000000,
        totalQuoted: 10000000,
        doors: [mockApprovedDoor],
      })
      tx.project.update.mockResolvedValue({
        id: 'prj-1',
        code: 'PRJ-2026-001',
        subtotalQuoted: 10000000,
        discountType: DiscountType.FIXED_AMOUNT,
        discountValue: 1000000,
        discountAmount: 1000000,
        discountReason: 'Bớt số lẻ hợp đồng',
        discountNote: null,
        discountAppliedAt: new Date(),
        totalQuoted: 9000000,
        unitPricePerM2: 3892734,
        totalAreaM2: 2.312,
      })
      tx.auditLog.create.mockResolvedValue({ id: 'audit-1' })

      const result = await service.applyDiscount(
        'prj-1',
        {
          discountType: DiscountType.FIXED_AMOUNT,
          discountValue: 1000000,
          discountReason: 'Bớt số lẻ hợp đồng',
        },
        'owner-uuid',
      )

      expect(result.project.discountAmount).toBe(1000000)
      expect(result.project.totalQuoted).toBe(9000000)
    })

    it('throws BadRequestException if discount percentage exceeds 100%', async () => {
      await expect(
        service.applyDiscount(
          'prj-1',
          {
            discountType: DiscountType.PERCENTAGE,
            discountValue: 105,
          },
          'owner-uuid',
        ),
      ).rejects.toThrow(BadRequestException)
    })

    it('throws BadRequestException if discount amount exceeds subtotal', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'prj-1',
        code: 'PRJ-2026-001',
        status: ProjectStatus.QUOTED,
        unitPricePerM2: 2500000,
        subtotalQuoted: 5000000,
        totalQuoted: 5000000,
        doors: [mockApprovedDoor],
      })

      await expect(
        service.applyDiscount(
          'prj-1',
          {
            discountType: DiscountType.FIXED_AMOUNT,
            discountValue: 12000000,
          },
          'owner-uuid',
        ),
      ).rejects.toThrow(BadRequestException)
    })

    it('throws BadRequestException if project is not in QUOTED status', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'prj-1',
        status: ProjectStatus.SURVEYING,
        doors: [mockApprovedDoor],
      })

      await expect(
        service.applyDiscount(
          'prj-1',
          {
            discountType: DiscountType.PERCENTAGE,
            discountValue: 10,
          },
          'owner-uuid',
        ),
      ).rejects.toThrow(BadRequestException)
    })

    it('throws NotFoundException if project is not found', async () => {
      tx.project.findUnique.mockResolvedValue(null)

      await expect(
        service.applyDiscount(
          'prj-unknown',
          {
            discountType: DiscountType.PERCENTAGE,
            discountValue: 10,
          },
          'owner-uuid',
        ),
      ).rejects.toThrow(NotFoundException)
    })
  })

  describe('removeDiscount', () => {
    it('successfully removes discount and restores subtotal', async () => {
      tx.project.findUnique.mockResolvedValue({
        id: 'prj-1',
        code: 'PRJ-2026-001',
        status: ProjectStatus.QUOTED,
        subtotalQuoted: 10000000,
        discountAmount: 1000000,
        doors: [mockApprovedDoor],
      })
      tx.project.update.mockResolvedValue({
        id: 'prj-1',
        code: 'PRJ-2026-001',
        subtotalQuoted: 10000000,
        totalQuoted: 10000000,
        unitPricePerM2: 4325260,
      })
      tx.auditLog.create.mockResolvedValue({ id: 'audit-1' })

      const result = await service.removeDiscount('prj-1', 'owner-uuid')

      expect(result.message).toContain('Đã hủy khuyến mãi và khôi phục giá gốc')
      expect(result.project.discountAmount).toBe(0)
      expect(result.project.totalQuoted).toBe(10000000)
      expect(tx.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'REMOVE_PROJECT_DISCOUNT',
            userId: 'owner-uuid',
          }),
        }),
      )
    })
  })

  describe('findDiscounts', () => {
    it('returns paginated list of discounted projects with percentage calculated', async () => {
      prisma.project.count.mockResolvedValue(1)
      prisma.project.findMany.mockResolvedValue([
        {
          id: 'prj-1',
          code: 'PRJ-2026-001',
          name: 'Biệt thự Thảo Điền',
          clientName: 'Anh Nam',
          clientPhone: '0901234567',
          status: ProjectStatus.QUOTED,
          totalAreaM2: 20,
          unitPricePerM2: 2500000,
          subtotalQuoted: 50000000,
          discountType: DiscountType.PERCENTAGE,
          discountValue: 10,
          discountAmount: 5000000,
          discountReason: 'Khách VIP',
          discountNote: null,
          discountAppliedAt: new Date('2026-11-20'),
          discountAppliedById: 'owner-uuid',
          totalQuoted: 45000000,
          createdAt: new Date(),
        },
      ])

      const result = await service.findDiscounts({ page: 1, limit: 10 })

      expect(result.meta.total).toBe(1)
      expect(result.items.length).toBe(1)
      expect(result.items[0].discountPercentage).toBe(10)
      expect(result.items[0].discountAmount).toBe(5000000)
    })
  })

  describe('getDiscountStatistics', () => {
    it('aggregates summary, byDiscountType, byReason, and recentDiscounts', async () => {
      prisma.project.findMany.mockResolvedValue([
        {
          id: 'prj-1',
          code: 'PRJ-2026-001',
          name: 'Dự án 1',
          clientName: 'Khách A',
          status: ProjectStatus.PRODUCTION_CONFIRMED,
          subtotalQuoted: 100000000,
          discountType: DiscountType.PERCENTAGE,
          discountValue: 10,
          discountAmount: 10000000,
          discountReason: 'Khách quen',
          totalQuoted: 90000000,
          discountAppliedAt: new Date('2026-11-15'),
        },
        {
          id: 'prj-2',
          code: 'PRJ-2026-002',
          name: 'Dự án 2',
          clientName: 'Khách B',
          status: ProjectStatus.QUOTED,
          subtotalQuoted: 50000000,
          discountType: DiscountType.FIXED_AMOUNT,
          discountValue: 2000000,
          discountAmount: 2000000,
          discountReason: 'Bớt số lẻ',
          totalQuoted: 48000000,
          discountAppliedAt: new Date('2026-11-18'),
        },
      ])

      const result = await service.getDiscountStatistics({})

      expect(result.summary.totalDiscountedProjects).toBe(2)
      expect(result.summary.totalOriginalRevenue).toBe(150000000)
      expect(result.summary.totalDiscountAmount).toBe(12000000)
      expect(result.summary.totalFinalRevenue).toBe(138000000)
      expect(result.summary.averageDiscountPercent).toBe(8)

      expect(result.byDiscountType.PERCENTAGE.count).toBe(1)
      expect(result.byDiscountType.PERCENTAGE.totalDiscountAmount).toBe(10000000)
      expect(result.byDiscountType.FIXED_AMOUNT.count).toBe(1)
      expect(result.byDiscountType.FIXED_AMOUNT.totalDiscountAmount).toBe(2000000)

      expect(result.byReason.length).toBe(2)
      expect(result.byReason[0].reason).toBe('Khách quen')
      expect(result.byReason[0].totalAmount).toBe(10000000)

      expect(result.recentDiscounts.length).toBe(2)
    })
  })
})
