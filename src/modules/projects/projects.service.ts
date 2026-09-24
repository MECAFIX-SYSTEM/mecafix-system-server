import { Injectable, NotFoundException, ConflictException, BadRequestException } from '@nestjs/common'
import { PrismaService } from '../../database/prisma.service'
import { CreateProjectDto } from './dto/create-project.dto'
import { ApproveTechnicalDto } from './dto/approve-technical.dto'
import { ProjectStatus, UserRole } from '@prisma/client'

@Injectable()
export class ProjectsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * [Luồng 1 - Khảo sát] Khởi tạo hồ sơ công trình cần giám sát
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
   * Xem chi tiết hồ sơ công trình, danh sách cửa và tiến độ kỹ thuật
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
            isGlassVerified: true,
          },
        },
        _count: {
          select: { tasks: true, qcTickets: true },
        },
      },
    })

    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    return project
  }

  /**
   * [Chốt chặn Luồng 1] Phê duyệt hồ sơ kỹ thuật & Phát lệnh sản xuất
   * Điều kiện tiên quyết: Công trình phải có ít nhất 1 bộ cửa đã bóc tách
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

    // Lưu biên bản phê duyệt kỹ thuật vào Audit Log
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
   * Chuyển trạng thái dự án (Gatekeeper kiểm soát QC xưởng và QC hiện trường)
   */
  async updateStatus(id: string, nextStatus: ProjectStatus, userRole: UserRole, userId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      include: { qcTickets: true },
    })

    if (!project) {
      throw new NotFoundException('Không tìm thấy hồ sơ công trình')
    }

    // Chốt chặn 1: Muốn xuất xưởng (READY_TO_SHIP) bắt buộc phải có biên bản QC Xưởng ĐẠT (Pass)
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

    // Chốt chặn 2: Muốn bàn giao (HANDED_OVER) bắt buộc phải có QC Hiện Trường ĐẠT (Pass)
    if (nextStatus === ProjectStatus.HANDED_OVER) {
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
}
