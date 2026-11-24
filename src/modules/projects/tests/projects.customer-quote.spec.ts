import { BadRequestException } from '@nestjs/common'
import { ProjectStatus } from '@prisma/client'
import { describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { QcEvidenceStorageService } from '../../qc/qc-evidence-storage.service'
import { ProjectsService } from '../projects.service'

describe('ProjectsService customer quote', () => {
  const service = new ProjectsService({} as PrismaService, {} as QcEvidenceStorageService)

  it('returns customer-facing quote data only after the project is quoted', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'project-1',
      code: 'PRJ-001',
      name: 'Project',
      status: ProjectStatus.QUOTED,
      clientName: 'Customer',
      clientPhone: '0900000000',
      clientAddress: 'Address',
      expectedDeliveryAt: null,
      doors: [
        {
          code: 'D1',
          doorType: 'CASEMENT_DOOR',
          system: 'XINGFA_65',
          systemName: 'Xingfa 65',
          aluminumColor: 'Đen nhám',
          glassType: 'TEMPERED_8MM',
          glassName: 'Kính cường lực 8mm',
          quantity: 1,
          areaM2PerDoor: 2,
          frameTotal: 1_000_000,
          glassTotal: 500_000,
          totalDoorPrice: 1_500_000,
        },
      ],
      totalAreaM2: 2,
      subtotalQuoted: 1_500_000,
      discountType: null,
      discountValue: 0,
      discountAmount: 0,
      totalQuoted: 1_500_000,
      totalProjectPrice: 1_500_000,
      depositPaid: 500_000,
      pendingDepositPaid: null,
      remainingAmount: 1_000_000,
    } as Awaited<ReturnType<ProjectsService['findOne']>>)

    await expect(service.getCustomerQuote('project-1')).resolves.toEqual(
      expect.objectContaining({
        status: ProjectStatus.QUOTED,
        customer: { name: 'Customer', phone: '0900000000', address: 'Address' },
        doors: [expect.objectContaining({ code: 'D1', totalDoorPrice: 1_500_000 })],
        totalQuoted: 1_500_000,
        depositPaid: 500_000,
        pendingDepositPaid: null,
        remainingAmount: 1_000_000,
      }),
    )
  })

  it('does not expose a customer quote before the project reaches QUOTED', async () => {
    jest
      .spyOn(service, 'findOne')
      .mockResolvedValue({ status: ProjectStatus.SURVEYING } as Awaited<ReturnType<ProjectsService['findOne']>>)

    await expect(service.getCustomerQuote('project-1')).rejects.toBeInstanceOf(BadRequestException)
  })
})
