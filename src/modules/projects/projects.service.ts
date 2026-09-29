import { Injectable, NotFoundException, ConflictException, BadRequestException } from '@nestjs/common'
import { PrismaService } from '../../database/prisma.service'
import { CreateProjectDto } from './dto/create-project.dto'
import { UpdateProjectDto } from './dto/update-project.dto'
import { AssignSurveyorDto } from './dto/assign-surveyor.dto'
import { ApproveTechnicalDto } from './dto/approve-technical.dto'
import { ProjectStatus, TaskStatus, TaskType, UserRole } from '@prisma/client'

@Injectable()
export class ProjectsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * [Luồng 1 - Bước 1] Khởi tạo hồ sơ công trình
   */
  async create(dto: CreateProjectDto, userId: string) {
    const existing = await this.prisma.project.findUnique({
      where: { code: dto.code },
    })

    if (existing) {
      throw new ConflictException(`Mã công trình '${dto.code}' đã tồn tại trong hệ thống`)
    }

    const project = await this.prisma.project.create({
      data: {
        code: dto.code,
        name: dto.name,
        clientName: dto.clientName,
        clientPhone: dto.clientPhone,
        clientAddress: dto.clientAddress,
        status: ProjectStatus.SURVEYING,
      },
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'CREATE_PROJECT',
        targetEntity: 'Project',
        targetId: project.id,
        metaData: { code: project.code, name: project.name },
      },
    })

    return project
  }

  /**
   * Lấy danh sách công trình theo dõi tiến độ
   */
  async findAll(status?: ProjectStatus) {
    return this.prisma.project.findMany({
      where: status ? { status } : undefined,
      include: {
        _count: {
          select: { doors: true, tasks: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    })
  }

  /**
   * [Thợ đo / Thợ hiện trường] Lấy danh sách công trình được giao cho cá nhân
   */
  async findMyAssignedProjects(userId: string) {
    return this.prisma.project.findMany({
      where: {
        tasks: {
          some: {
            assignedToId: userId,
          },
        },
      },
      include: {
        _count: {
          select: { doors: true, tasks: true },
        },
      },
      orderBy: { updatedAt: 'desc' },
    })
  }

  /**
   * Xem chi tiết hồ sơ công trình kèm danh sách cửa và tiến độ tác vụ
   */
  async findOne(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      include: {
        doors: {
          select: {
            id: true,
            code: true,
            doorType: true,
            system: true,
            rawWidth: true,
            rawHeight: true,
            quantity: true,
            glassType: true,
            glassWidthTheory: true,
            glassHeightTheory: true,
            glassActualW: true,
            glassActualH: true,
            isGlassVerified: true,
          },
        },
        tasks: {
          select: {
            id: true,
            taskType: true,
            status: true,
            targetQuota: true,
            completedQuota: true,
            assignedTo: {
              select: {
                id: true,
                fullName: true,
                phone: true,
                role: true,
              },
            },
          },
        },
        _count: {
          select: { doors: true, tasks: true, qcTickets: true },
        },
      },
    })

    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    return project
  }

  /**
   * [Chủ xưởng] Phân công Thợ đo phụ trách khảo sát
   */
  async assignSurveyor(id: string, dto: AssignSurveyorDto, currentUserId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
    })

    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    const surveyor = await this.prisma.user.findUnique({
      where: { id: dto.surveyorId },
    })

    if (!surveyor || !surveyor.isActive) {
      throw new BadRequestException('Tài khoản thợ đo không tồn tại hoặc đã bị khóa')
    }

    if (surveyor.role !== UserRole.SURVEYOR && surveyor.role !== UserRole.SHOP_OWNER) {
      throw new BadRequestException('Chỉ có thể phân công cho Thợ đo (SURVEYOR) hoặc Chủ xưởng')
    }

    // Tìm task khảo sát/hiện trường đã có của công trình chưa
    const existingTask = await this.prisma.task.findFirst({
      where: {
        projectId: id,
        taskType: TaskType.ON_SITE_INSTALLATION,
      },
    })

    if (existingTask) {
      await this.prisma.task.update({
        where: { id: existingTask.id },
        data: {
          assignedToId: surveyor.id,
          status: TaskStatus.TODO,
        },
      })
    } else {
      await this.prisma.task.create({
        data: {
          projectId: id,
          assignedToId: surveyor.id,
          taskType: TaskType.ON_SITE_INSTALLATION,
          status: TaskStatus.TODO,
          targetQuota: 1,
        },
      })
    }

    // Ghi nhận nhiệm vụ vào AuditLog
    await this.prisma.auditLog.create({
      data: {
        userId: currentUserId,
        action: 'ASSIGN_SURVEYOR',
        targetEntity: 'Project',
        targetId: id,
        metaData: {
          surveyorId: surveyor.id,
          surveyorName: surveyor.fullName,
          surveyorPhone: surveyor.phone,
          note: `Khảo sát hiện trường: ${project.name} (${project.clientAddress})`,
        },
      },
    })

    return {
      message: `Đã phân công thợ đo ${surveyor.fullName} phụ trách khảo sát công trình`,
      projectId: id,
      surveyor: {
        id: surveyor.id,
        fullName: surveyor.fullName,
        phone: surveyor.phone,
      },
    }
  }

  /**
   * [Chốt chặn Luồng 1] Phê duyệt kỹ thuật & Phát lệnh đưa vào sản xuất
   */
  async approveTechnical(id: string, dto: ApproveTechnicalDto, userId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      include: { doors: true },
    })

    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    if (project.doors.length === 0) {
      throw new BadRequestException(
        'Công trình chưa có bộ cửa nào được bóc tách kỹ thuật. Không thể phát lệnh sản xuất!',
      )
    }

    const updated = await this.prisma.project.update({
      where: { id },
      data: {
        status: ProjectStatus.PRODUCTION_CONFIRMED,
      },
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'APPROVE_TECHNICAL_AND_START_PRODUCTION',
        targetEntity: 'Project',
        targetId: id,
        metaData: {
          note: dto.technicalNote || 'Đã duyệt kích thước và phương án kỹ thuật',
          totalDoors: project.doors.length,
        },
      },
    })

    return updated
  }

  /**
   * Chuyển trạng thái dự án (Có State Machine Validation & Chốt chặn QC)
   */
  async updateStatus(id: string, nextStatus: ProjectStatus, userRole: UserRole, userId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      include: { qcTickets: true },
    })

    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    // 1. Ma trận chuyển trạng thái hợp lệ theo enum ProjectStatus
    const VALID_TRANSITIONS: Partial<Record<ProjectStatus, ProjectStatus[]>> = {
      [ProjectStatus.SURVEYING]: [ProjectStatus.QUOTED, ProjectStatus.PRODUCTION_CONFIRMED],
      [ProjectStatus.QUOTED]: [ProjectStatus.PRODUCTION_CONFIRMED, ProjectStatus.SURVEYING],
      [ProjectStatus.PRODUCTION_CONFIRMED]: [ProjectStatus.MANUFACTURING],
      [ProjectStatus.MANUFACTURING]: [ProjectStatus.READY_TO_SHIP],
      [ProjectStatus.READY_TO_SHIP]: [ProjectStatus.INSTALLING],
      [ProjectStatus.INSTALLING]: [ProjectStatus.QC_PASSED],
      [ProjectStatus.QC_PASSED]: [ProjectStatus.HANDED_OVER],
      [ProjectStatus.HANDED_OVER]: [ProjectStatus.SETTLED],
    }

    const allowedStatuses = VALID_TRANSITIONS[project.status] || []
    if (!allowedStatuses.includes(nextStatus)) {
      throw new BadRequestException(
        `Không thể chuyển từ trạng thái '${project.status}' sang '${nextStatus}'. Sai luồng quy trình!`,
      )
    }

    // 2. Chốt chặn QC Xưởng: Phải có biên bản QC xưởng ĐẠT trước khi xuất xe
    if (nextStatus === ProjectStatus.READY_TO_SHIP) {
      const hasShopQcPassed = project.qcTickets.some(
        (ticket) => ticket.stage === 'SHOP_INSPECTION' && ticket.isPassed === true,
      )
      if (!hasShopQcPassed) {
        throw new BadRequestException(
          'Chưa có biên bản nghiệm thu QC Xưởng đạt chuẩn. Hệ thống khóa không cho xuất xe!',
        )
      }
    }

    // 3. Chốt chặn QC Hiện trường: Phải có biên bản QC hiện trường ĐẠT trước khi chuyển sang QC_PASSED
    if (nextStatus === ProjectStatus.QC_PASSED) {
      const hasSiteQcPassed = project.qcTickets.some(
        (ticket) => ticket.stage === 'ON_SITE_INSPECTION' && ticket.isPassed === true,
      )
      if (!hasSiteQcPassed) {
        throw new BadRequestException('Công trình chưa được QC hiện trường nghiệm thu đạt chuẩn kỹ thuật lắp đặt!')
      }
    }

    const updated = await this.prisma.project.update({
      where: { id },
      data: { status: nextStatus },
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: `TRANSITION_TO_${nextStatus}`,
        targetEntity: 'Project',
        targetId: id,
      },
    })

    return updated
  }

  /**
   * Cập nhật thông tin công trình
   */
  async update(id: string, dto: UpdateProjectDto, userId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
    })

    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    if (dto.code && dto.code !== project.code) {
      const existing = await this.prisma.project.findUnique({
        where: { code: dto.code },
      })
      if (existing) {
        throw new ConflictException(`Mã công trình '${dto.code}' đã được sử dụng`)
      }
    }

    const updated = await this.prisma.project.update({
      where: { id },
      data: {
        ...(dto.code && { code: dto.code }),
        ...(dto.name && { name: dto.name }),
        ...(dto.clientName && { clientName: dto.clientName }),
        ...(dto.clientPhone && { clientPhone: dto.clientPhone }),
        ...(dto.clientAddress && { clientAddress: dto.clientAddress }),
      },
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'UPDATE_PROJECT',
        targetEntity: 'Project',
        targetId: id,
        metaData: { ...dto },
      },
    })

    return updated
  }

  /**
   * [Chủ xưởng] Xóa hồ sơ công trình
   */
  async remove(id: string, userId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      include: { doors: true },
    })

    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    if (project.status !== ProjectStatus.SURVEYING) {
      throw new BadRequestException('Công trình đã qua bước khảo sát / đã duyệt sản xuất. Không được phép xóa hồ sơ!')
    }

    await this.prisma.project.delete({
      where: { id },
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'DELETE_PROJECT',
        targetEntity: 'Project',
        targetId: id,
        metaData: { code: project.code, name: project.name },
      },
    })

    return { message: `Đã xóa thành công hồ sơ công trình ${project.code}` }
  }

  /**
   * Lấy danh sách thợ đo (SURVEYOR) khả dụng để chủ xưởng phân công
   */
  async findAvailableSurveyors() {
    return this.prisma.user.findMany({
      where: {
        role: UserRole.SURVEYOR,
        isActive: true,
      },
      select: {
        id: true,
        fullName: true,
        phone: true,
        role: true,
        isActive: true,
      },
      orderBy: { fullName: 'asc' },
    })
  }
}
