/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import { Injectable, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common'
import { PrismaService } from '../../database/prisma.service'
import { StartInstallationDto } from './dto/start-installation.dto'
import { UpdateInstallationProgressDto } from './dto/update-installation-progress.dto'
import { SubmitSiteQcDto } from './dto/submit-site-qc.dto'
import { ProjectStatus, TaskStatus, TaskType, QcStage, Prisma } from '@prisma/client'

@Injectable()
export class InstallationService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Định nghĩa danh sách checklist đồ nghề mẫu tiêu chuẩn của hệ thống
   */
  private getStandardToolChecklist() {
    return [
      { key: 'doorUnits', label: 'Bộ cửa chính & Cánh cửa theo đơn hàng' },
      { key: 'glassPanes', label: 'Kính cường lực / Kính hộp các loại' },
      { key: 'hardwareAccessories', label: 'Bộ phụ kiện đồng bộ (Tay nắm, khóa, thanh chuyển động)' },
      { key: 'hinges', label: 'Bản lề chịu lực chuyên dụng' },
      { key: 'fasteningScrews', label: 'Vít nở inox, tắc kê, con kê chèn kính' },
      { key: 'waterproofSilicone', label: 'Súng bắn keo Silicone & Chai keo chống thấm' },
      { key: 'foamExpander', label: 'Súng bắn keo bọt nở & Chai bọt Foam' },
      { key: 'drillingMachine', label: 'Máy khoan cầm tay & Mũi khoan chuyên dụng' },
      { key: 'nivoMachine', label: 'Máy cân mực laser (Nivo) & Chân máy' },
      { key: 'rubberHammer', label: 'Búa cao su, hít kính & Dụng cụ đo đạc' },
    ]
  }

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

    return {
      standardChecklist: this.getStandardToolChecklist(),
      tasks,
    }
  }

  /**
   * [Bước 1] Kiểm tra đồ nghề trước xuất xe & Bắt đầu tính giờ thi công (Validation đủ checklist động)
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

    // Kiểm tra trạng thái dự án không được phép ở các trạng thái đã hoàn tất bàn giao/quyết toán
    if (task.project.status === ProjectStatus.HANDED_OVER || task.project.status === ProjectStatus.SETTLED) {
      throw new BadRequestException('Không thể bắt đầu lắp đặt cho dự án đã được bàn giao hoặc quyết toán')
    }

    // Kiểm tra động danh sách checklist đồ nghề bắt buộc
    const standardItems = this.getStandardToolChecklist()
    const checkItems = (dto.checkItems || {}) as Record<string, boolean>

    for (const item of standardItems) {
      if (checkItems[item.key] !== true) {
        throw new BadRequestException(
          `Vui lòng kiểm tra và xác nhận hoàn tất mục đồ nghề bắt buộc: "${item.label}" trước khi bắt đầu!`,
        )
      }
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
        message: 'Đã hoàn tất kiểm tra đầy đủ đồ nghề xuất xe và bắt đầu thi công lắp đặt',
        task: updatedTask,
        toolCheckTicket,
      }
    })
  }

  /**
   * [Bước 2] Thợ cập nhật tiến độ thi công & tải ảnh chi tiết theo từng giai đoạn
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

    const updatedTask = await this.prisma.task.update({
      where: { id: taskId },
      data: {
        ...(dto.completedQuota !== undefined && { completedQuota: dto.completedQuota }),
        progressImages: dto.progressImages as unknown as Prisma.InputJsonValue,
      },
    })

    return {
      message: 'Cập nhật tiến độ hiện trường thành công',
      task: updatedTask,
    }
  }

  /**
   * [Bước 2] Thợ hoàn thành lắp đặt hiện trường (Yêu cầu bắt buộc phải có ảnh tiến độ chi tiết)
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

    // Kiểm tra bắt buộc phải có thông tin ảnh tiến độ chi tiết đã được cập nhật trước đó
    if (!task.progressImages) {
      throw new BadRequestException(
        'Bạn phải cập nhật đầy đủ ảnh tiến độ thi công (Nivo, keo bọt, silicone) trước khi báo cáo hoàn thành!',
      )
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
   * [Bước 4] Giám sát kỹ thuật hiện trường (On-site QC Pass / Fail theo từng cửa)
   * Chỉ chuyển Project lên QC_PASSED khi TẤT CẢ các bộ cửa ở lần kiểm định mới nhất đều đạt chuẩn.
   */
  async submitSiteQc(projectId: string, dto: SubmitSiteQcDto, inspectorId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: { doors: true },
    })

    if (!project) {
      throw new NotFoundException('Hồ sơ công trình không tồn tại')
    }

    // 1. Kiểm tra bộ cửa có tồn tại và thuộc dự án này hay không
    const door = await this.prisma.door.findFirst({
      where: {
        id: dto.doorId,
        projectId,
      },
    })

    if (!door) {
      throw new NotFoundException('Không tìm thấy thông tin bộ cửa này trong công trình')
    }

    // 2. Kiểm tra lý do khi đánh rớt
    if (!dto.isPassed && !dto.failReason) {
      throw new BadRequestException('Khi đánh rớt kiểm định kỹ thuật (isPassed = false), bắt buộc phải có failReason!')
    }

    return this.prisma.$transaction(async (tx) => {
      // 3. Tạo phiếu QC hiện trường gắn chặt với từng bộ cửa
      const qcTicket = await tx.qcTicket.create({
        data: {
          projectId,
          doorId: dto.doorId,
          inspectorId,
          stage: QcStage.ON_SITE_INSPECTION,
          isPassed: dto.isPassed,
          failReason: dto.failReason,
          checkItems: dto.checkItems as Prisma.InputJsonValue,
          evidenceImages: dto.evidenceImages as unknown as Prisma.InputJsonValue,
        },
      })

      // 4. Trường hợp KHÔNG ĐẠT: Phạt task của cửa này về REWORK
      if (!dto.isPassed) {
        const targetTasks = await tx.task.findMany({
          where: {
            projectId,
            doorId: dto.doorId,
            taskType: TaskType.ON_SITE_INSTALLATION,
          },
        })

        for (const targetTask of targetTasks) {
          await tx.task.update({
            where: { id: targetTask.id },
            data: {
              status: TaskStatus.REWORK,
              reworkCount: { increment: 1 },
              reworkReason: `[Cửa ${door.code}] ${dto.failReason}`,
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
              doorId: dto.doorId,
              doorCode: door.code,
              failReason: dto.failReason,
              reworkedTasksCount: targetTasks.length,
            },
          },
        })

        return {
          message: `QC cửa ${door.code}: KHÔNG ĐẠT. Tác vụ lắp đặt đã bị đẩy về REWORK!`,
          qcTicket,
          isPassed: false,
        }
      }

      // 5. Trường hợp ĐẠT: Kiểm tra xem TẤT CẢ các bộ cửa ở lần kiểm định MỚI NHẤT đều đã pass
      const totalDoorsCount = project.doors.length

      const allQcTickets = await tx.qcTicket.findMany({
        where: {
          projectId,
          stage: QcStage.ON_SITE_INSPECTION,
        },
        orderBy: { createdAt: 'desc' },
      })

      const latestQcPerDoor = new Map<string, boolean>()
      for (const ticket of allQcTickets) {
        if (ticket.doorId && !latestQcPerDoor.has(ticket.doorId)) {
          latestQcPerDoor.set(ticket.doorId, ticket.isPassed)
        }
      }
      latestQcPerDoor.set(dto.doorId, true)

      const allDoorsPassed = project.doors.every((d) => latestQcPerDoor.get(d.id) === true)

      let projectUpdated = false
      if (allDoorsPassed && totalDoorsCount > 0) {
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
            doorId: dto.doorId,
            doorCode: door.code,
            projectStatusUpdated: projectUpdated ? ProjectStatus.QC_PASSED : project.status,
          },
        },
      })

      return {
        message: projectUpdated
          ? `Nghiệm thu cửa ${door.code} thành công. TẤT CẢ các bộ cửa trong công trình đã đạt chuẩn ở lần kiểm định mới nhất, chuyển sang trạng thái QC_PASSED!`
          : `Nghiệm thu cửa ${door.code} ĐẠT CHUẨN! (Vẫn còn các bộ cửa khác chưa đạt ở lần kiểm định mới nhất)`,
        qcTicket,
        isPassed: true,
      }
    })
  }
}
