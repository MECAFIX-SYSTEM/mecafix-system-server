import { Test, TestingModule } from '@nestjs/testing'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { ProjectsService } from '../projects.service'

describe('ProjectsService', () => {
  let service: ProjectsService

  const mockPrisma = {
    project: {
      findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
  }

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProjectsService,
        {
          provide: PrismaService,
          useValue: mockPrisma,
        },
      ],
    }).compile()

    service = module.get<ProjectsService>(ProjectsService)
    jest.clearAllMocks()
  })

  describe('findMyAssignedProjects', () => {
    it('chỉ lấy công trình được phân công trực tiếp cho surveyor và trả thông tin surveyor', async () => {
      const projects = [
        {
          id: 'project-1',
          assignedTo: {
            id: 'surveyor-1',
            fullName: 'Nguyễn Văn Thợ Đo',
            phone: '0900000000',
            role: 'SURVEYOR',
          },
        },
      ]
      mockPrisma.project.findMany.mockResolvedValue(projects)

      await expect(service.findMyAssignedProjects('surveyor-1')).resolves.toBe(projects)
      expect(mockPrisma.project.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { assignedToId: 'surveyor-1' },
          include: expect.objectContaining({
            assignedTo: {
              select: {
                id: true,
                fullName: true,
                phone: true,
                role: true,
              },
            },
          }),
        }),
      )
    })
  })
})
