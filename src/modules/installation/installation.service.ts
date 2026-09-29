/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import { Injectable, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common'
import { PrismaService } from '../../database/prisma.service'
import { StartInstallationDto } from './dto/start-installation.dto'
import { UpdateInstallationProgressDto } from './dto/update-installation-progress.dto'
import { CreateSiteExpenseDto } from './dto/create-site-expense.dto'
import { SubmitSiteQcDto } from './dto/submit-site-qc.dto'
import { ProjectStatus, TaskStatus, TaskType, QcStage, UserRole, Prisma } from '@prisma/client'
import { Decimal } from '@prisma/client/runtime/client'

@Injectable()
export class InstallationService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * [Bước 1] Thợ xem danh sách Task lắp đặt được giao và checklist mẫu
   */
  async getMyInstallationTasks(userId: string) {
    const tasks = await this.prisma.task.findMany({
      where: {
        assignedToId: userId,
        taskType: TaskType.ON_SITE_INSTALLATION,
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
            rawWidth: true,
            rawHeight: true,
            wallNotes: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    })

    const standardChecklist = [
      { key: 'nivoMachine', label: 'Máy cân mực laser (Nivo) & Chân máy' },
      { key: 'foamGun', label: 'Súng bắn keo bọt nở & Chai bọt Foam' },
      { key: 'siliconeGun', label: 'Súng bắn keo Silicone & Chai keo chống thấm' },
      { key: 'hexScrews', label: 'Vít nở inox, tắc kê, con kê chèn kính' },
      { key: 'rubberHammer', label: 'Búa cao su, hít kính chuyên dụng' },
    ]

    return {
      standardChecklist,
      tasks,
    }
  }

  /**
   * [Bước 1] Kiểm tra đồ nghề trước xuất xe & Bắt đầu tính giờ thi công
   */
  async startInstallation(taskId: string, dto: StartInstallationDto, installerId: string) {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      include: { project: true },
    })

    if (!task) {
      throw new NotFoundException('Không tìm thấy nhiệm vụ lắp đặt')
    }

    if (task.assignedToId !== installerId) {
      throw new ForbiddenException('Bạn không được phân công thực hiện nhiệm vụ này')
    }

    if (task.taskType !== TaskType.ON_SITE_INSTALLATION) {
      throw new BadRequestException('Nhiệm vụ này không thuộc loại Lắp đặt hiện trường (ON_SITE_INSTALLATION)')
    }

    if (task.status === TaskStatus.DONE) {
      throw new BadRequestException('Nhiệm vụ này đã được hoàn thành trước đó')
    }

    return this.prisma.$transaction(async (tx) => {
      // 1. Tạo phiếu QC kiểm đồ nghề (TOOL_CHECK)
      const toolCheckTicket = await tx.qcTicket.create({
        data: {
          projectId: task.projectId,
          doorId: task.doorId,
          inspectorId: installerId,
          stage: QcStage.TOOL_CHECK,
          isPassed: true,
          checkItems: dto.checkItems as Prisma.InputJsonValue,
          evidenceImages: dto.evidenceImages as Prisma.InputJsonValue,
        },
      })

      // 2. Chuyển Task sang IN_PROGRESS và bắt đầu đếm thời gian
      const updatedTask = await tx.task.update({
        where: { id: taskId },
        data: {
          status: TaskStatus.IN_PROGRESS,
          startedAt: task.startedAt ?? new Date(),
        },
      })

      // 3. Nếu dự án đang ở READY_TO_SHIP, chuyển sang INSTALLING
      if (task.project.status === ProjectStatus.READY_TO_SHIP) {
        await tx.project.update({
          where: { id: task.projectId },
          data: { status: ProjectStatus.INSTALLING },
        })
      }

      // 4. Ghi Audit Log
      await tx.auditLog.create({
        data: {
          userId: installerId,
          action: 'START_ON_SITE_INSTALLATION',
          targetEntity: 'Task',
          targetId: taskId,
          metaData: {
            projectId: task.projectId,
            qcTicketId: toolCheckTicket.id,
            note: dto.note,
          },
        },
      })

      return {
        message: 'Đã hoàn tất kiểm đồ nghề xuất xe và bắt đầu thi công lắp đặt',
        task: updatedTask,
        toolCheckTicket,
      }
    })
  }

  /**
   * [Bước 2] Thợ cập nhật tiến độ thi công & tải ảnh realtime
   */
  async updateProgress(taskId: string, dto: UpdateInstallationProgressDto, installerId: string) {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
    })

    if (!task) {
      throw new NotFoundException('Không tìm thấy nhiệm vụ lắp đặt')
    }

    if (task.assignedToId !== installerId) {
      throw new ForbiddenException('Bạn không có quyền cập nhật tiến độ cho nhiệm vụ này')
    }

    if (task.status === TaskStatus.TODO) {
      throw new BadRequestException('Bạn cần xác nhận kiểm tra đồ nghề và bắt đầu nhiệm vụ trước')
    }

    const currentImages = Array.isArray(task.progressImages) ? (task.progressImages as string[]) : []
    const updatedImages = dto.newProgressImages ? [...currentImages, ...dto.newProgressImages] : currentImages

    const updatedTask = await this.prisma.task.update({
      where: { id: taskId },
      data: {
        ...(dto.completedQuota !== undefined && { completedQuota: dto.completedQuota }),
        progressImages: updatedImages as Prisma.InputJsonValue,
      },
    })

    return {
      message: 'Cập nhật tiến độ hiện trường thành công',
      task: updatedTask,
    }
  }

  /**
   * [Bước 2] Thợ hoàn thành lắp đặt hiện trường
   */
  async completeInstallation(taskId: string, installerId: string) {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
    })

    if (!task) {
      throw new NotFoundException('Không tìm thấy nhiệm vụ lắp đặt')
    }

    if (task.assignedToId !== installerId) {
      throw new ForbiddenException('Bạn không có quyền hoàn thành nhiệm vụ này')
    }

    if (task.status === TaskStatus.DONE) {
      throw new BadRequestException('Nhiệm vụ này đã được hoàn thành')
    }

    const now = new Date()
    const startedAt = task.startedAt ?? now
    const durationSeconds = Math.max(0, Math.floor((now.getTime() - startedAt.getTime()) / 1000))

    const updatedTask = await this.prisma.$transaction(async (tx) => {
      const result = await tx.task.update({
        where: { id: taskId },
        data: {
          status: TaskStatus.DONE,
          completedAt: now,
          durationSeconds: task.durationSeconds + durationSeconds,
          completedQuota: task.targetQuota,
        },
      })

      await tx.auditLog.create({
        data: {
          userId: installerId,
          action: 'COMPLETE_ON_SITE_INSTALLATION',
          targetEntity: 'Task',
          targetId: taskId,
          metaData: {
            durationSeconds,
            projectId: task.projectId,
          },
        },
      })

      return result
    })

    return {
      message: 'Đã báo cáo hoàn thành lắp đặt. Hệ thống sẵn sàng cho On-site QC nghiệm thu!',
      task: updatedTask,
    }
  }

  /**
   * [Bước 3] Thợ ghi nhận chi phí phát sinh thực tế tại công trình
   */
  async createSiteExpense(projectId: string, dto: CreateSiteExpenseDto, userId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
    })

    if (!project) {
      throw new NotFoundException('Hồ sơ công trình không tồn tại')
    }

    const expense = await this.prisma.projectExpense.create({
      data: {
        projectId,
        reportedById: userId,
        expenseType: dto.expenseType,
        amount: new Decimal(dto.amount),
        description: dto.description,
        receiptImageUrl: dto.receiptImageUrl,
        isApproved: false, // Chờ Chủ xưởng duyệt khi quyết toán
      },
    })

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'CREATE_SITE_EXPENSE',
        targetEntity: 'ProjectExpense',
        targetId: expense.id,
        metaData: {
          projectId,
          amount: dto.amount,
          expenseType: dto.expenseType,
        },
      },
    })

    return {
      message: 'Đã gửi ghi nhận chi phí phát sinh, đang chờ Chủ xưởng phê duyệt',
      expense,
    }
  }

  /**
   * [Bước 4] Giám sát kỹ thuật hiện trường (On-site QC Pass / Fail)
   * Có cơ chế QC Blocking: Đánh rớt sẽ phạt Task về REWORK
   */
  async submitSiteQc(projectId: string, dto: SubmitSiteQcDto, inspectorId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
    })

    if (!project) {
      throw new NotFoundException('Hồ sơ công trình không tồn tại')
    }

    if (!dto.isPassed && !dto.failReason) {
      throw new BadRequestException('Khi đánh rớt kiểm định kỹ thuật (isPassed = false), bắt buộc phải có failReason!')
    }

    return this.prisma.$transaction(async (tx) => {
      // 1. Tạo phiếu QC hiện trường
      const qcTicket = await tx.qcTicket.create({
        data: {
          projectId,
          doorId: dto.doorId,
          inspectorId,
          stage: QcStage.ON_SITE_INSPECTION,
          isPassed: dto.isPassed,
          failReason: dto.failReason,
          checkItems: dto.checkItems as Prisma.InputJsonValue,
          evidenceImages: dto.evidenceImages as Prisma.InputJsonValue,
        },
      })

      if (!dto.isPassed) {
        // [CƠ CHẾ QC BLOCKING] Phạt các task liên quan về REWORK
        const targetTasks = await tx.task.findMany({
          where: {
            projectId,
            taskType: TaskType.ON_SITE_INSTALLATION,
            ...(dto.doorId ? { doorId: dto.doorId } : {}),
          },
        })

        for (const targetTask of targetTasks) {
          await tx.task.update({
            where: { id: targetTask.id },
            data: {
              status: TaskStatus.REWORK,
              reworkCount: { increment: 1 },
              reworkReason: dto.failReason,
            },
          })
        }

        await tx.auditLog.create({
          data: {
            userId: inspectorId,
            action: 'QC_ON_SITE_REJECTED',
            targetEntity: 'QcTicket',
            targetId: qcTicket.id,
            metaData: {
              projectId,
              failReason: dto.failReason,
              reworkedTasksCount: targetTasks.length,
            },
          },
        })

        return {
          message: 'QC Hiện trường: KHÔNG ĐẠT. Các tác vụ đã bị đẩy về trạng thái sửa chữa (REWORK)!',
          qcTicket,
          isPassed: false,
        }
      }

      // [TRƯỜNG HỢP QC PASS] Kiểm tra nếu tất cả task lắp đặt đã xong -> Chuyển Project sang QC_PASSED
      const incompleteTasksCount = await tx.task.count({
        where: {
          projectId,
          taskType: TaskType.ON_SITE_INSTALLATION,
          status: { not: TaskStatus.DONE },
        },
      })

      let projectUpdated = false
      if (incompleteTasksCount === 0) {
        await tx.project.update({
          where: { id: projectId },
          data: { status: ProjectStatus.QC_PASSED },
        })
        projectUpdated = true
      }

      await tx.auditLog.create({
        data: {
          userId: inspectorId,
          action: 'QC_ON_SITE_PASSED',
          targetEntity: 'QcTicket',
          targetId: qcTicket.id,
          metaData: {
            projectId,
            projectStatusUpdated: projectUpdated ? ProjectStatus.QC_PASSED : project.status,
          },
        },
      })

      return {
        message: projectUpdated
          ? 'Nghiệm thu hiện trường ĐẠT CHUẨN! Dự án đã chuyển sang trạng thái QC_PASSED (Sẵn sàng bàn giao).'
          : 'Nghiệm thu hạng mục thành công!',
        qcTicket,
        isPassed: true,
      }
    })
  }
}
