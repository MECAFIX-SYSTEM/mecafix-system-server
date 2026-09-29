/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import { Injectable, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common'
import { PrismaService } from '../../database/prisma.service'
import { CreateWarrantyTicketDto } from './dto/create-warranty-ticket.dto'
import { ResolveWarrantyTicketDto } from './dto/resolve-warranty-ticket.dto'
import { ProjectStatus, TaskStatus, TaskType, UserRole, Prisma } from '@prisma/client'

@Injectable()
export class WarrantyService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * [1. CHỦ XƯỞNG] Tiếp nhận sự cố & Phân công thợ bảo hành
   */
  async createWarrantyTicket(projectId: string, dto: CreateWarrantyTicketDto, ownerId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
    })

    if (!project) {
      throw new NotFoundException('Hồ sơ công trình không tồn tại')
    }

    // Chỉ tiếp nhận bảo hành khi công trình đã hoàn tất thi công (từ QC_PASSED trở đi)
    const validStatuses: ProjectStatus[] = [ProjectStatus.QC_PASSED, ProjectStatus.HANDED_OVER, ProjectStatus.SETTLED]
    if (!validStatuses.includes(project.status)) {
      throw new BadRequestException(
        `Công trình đang ở trạng thái '${project.status}'. Nghiệp vụ bảo hành chỉ áp dụng khi công trình đã nghiệm thu (QC_PASSED, HANDED_OVER, SETTLED)!`,
      )
    }

    const door = await this.prisma.door.findFirst({
      where: { id: dto.doorId, projectId },
    })

    if (!door) {
      throw new NotFoundException('Bộ cửa không tồn tại trong công trình này')
    }

    const assignedWorker = await this.prisma.user.findUnique({
      where: { id: dto.assignedToId },
    })

    if (!assignedWorker || !assignedWorker.isActive) {
      throw new BadRequestException('Tài khoản thợ phân công không tồn tại hoặc đã bị khóa')
    }

    // Tạo Task bảo hành độc lập, không làm thay đổi trạng thái Project
    const warrantyTask = await this.prisma.task.create({
      data: {
        projectId,
        doorId: dto.doorId,
        assignedToId: dto.assignedToId,
        taskType: TaskType.WARRANTY_REPAIR,
        status: TaskStatus.TODO,
        targetQuota: 1,
        reworkReason: dto.issueDescription,
        progressImages: dto.evidenceImages ? (dto.evidenceImages as Prisma.InputJsonValue) : undefined,
      },
      include: {
        door: {
          select: { code: true, doorType: true, system: true },
        },
        assignedTo: {
          select: { id: true, fullName: true, phone: true },
        },
      },
    })

    await this.prisma.auditLog.create({
      data: {
        userId: ownerId,
        action: 'CREATE_WARRANTY_TICKET',
        targetEntity: 'Task',
        targetId: warrantyTask.id,
        metaData: {
          projectId,
          doorCode: door.code,
          assignedWorker: assignedWorker.fullName,
          issueDescription: dto.issueDescription,
        },
      },
    })

    return {
      message: `Đã tiếp nhận sự cố và phân công thợ ${assignedWorker.fullName} đến bảo hành bộ cửa ${door.code}`,
      warrantyTask,
    }
  }

  /**
   * [2. THỢ LẮP] Xem danh sách các sự cố bảo hành được giao
   */
  async getMyWarrantyTickets(userId: string) {
    const tasks = await this.prisma.task.findMany({
      where: {
        assignedToId: userId,
        taskType: TaskType.WARRANTY_REPAIR,
      },
      include: {
        project: {
          select: {
            id: true,
            code: true,
            name: true,
            clientName: true,
            clientPhone: true,
            clientAddress: true,
            status: true,
          },
        },
        door: {
          select: {
            id: true,
            code: true,
            doorType: true,
            system: true,
            rawWidth: true,
            rawHeight: true,
            wallNotes: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    })

    return tasks
  }

  /**
   * [3. THỢ LẮP] Báo cáo đã khắc phục xong sự cố bảo hành tại hiện trường
   */
  async resolveWarrantyTicket(taskId: string, dto: ResolveWarrantyTicketDto, installerId: string) {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      include: { project: true, door: true },
    })

    if (!task) {
      throw new NotFoundException('Không tìm thấy phiếu yêu cầu bảo hành')
    }

    if (task.assignedToId !== installerId) {
      throw new ForbiddenException('Bạn không được phân công thực hiện phiếu bảo hành này')
    }

    if (task.taskType !== TaskType.WARRANTY_REPAIR) {
      throw new BadRequestException('Nhiệm vụ này không phải là tác vụ sửa chữa bảo hành (WARRANTY_REPAIR)')
    }

    if (task.status === TaskStatus.DONE) {
      throw new BadRequestException('Phiếu bảo hành này đã được hoàn tất trước đó')
    }

    const currentImages = Array.isArray(task.progressImages) ? (task.progressImages as string[]) : []
    const updatedImages = [...currentImages, ...dto.resolutionImages]

    const updatedTask = await this.prisma.task.update({
      where: { id: taskId },
      data: {
        status: TaskStatus.DONE,
        completedAt: new Date(),
        completedQuota: task.targetQuota,
        progressImages: updatedImages as Prisma.InputJsonValue,
      },
    })

    await this.prisma.auditLog.create({
      data: {
        userId: installerId,
        action: 'RESOLVE_WARRANTY_TICKET',
        targetEntity: 'Task',
        targetId: taskId,
        metaData: {
          projectId: task.projectId,
          doorCode: task.door?.code,
          resolutionNote: dto.resolutionNote,
        },
      },
    })

    return {
      message: 'Đã hoàn tất khắc phục sự cố bảo hành và lưu ảnh minh chứng thành công',
      task: updatedTask,
    }
  }
}
