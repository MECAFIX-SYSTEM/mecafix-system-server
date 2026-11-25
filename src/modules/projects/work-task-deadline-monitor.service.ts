import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { ProjectStatus, TaskStatus, TaskType, UserRole } from '@prisma/client'
import { PrismaService } from '../../database/prisma.service'
import { NotificationsService } from '../notifications/notifications.service'
import { NotificationType } from '../notifications/schemas/notification.schema'
import {
  CLEANING_PROJECT_STATUSES,
  DOOR_TASK_TYPES,
  DOOR_TASK_WORK_NAME,
  NO_APPOINTMENT_TASK_TYPES,
} from '../door-assignments/door-task.constants'

@Injectable()
export class WorkTaskDeadlineMonitor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WorkTaskDeadlineMonitor.name)
  private timer: NodeJS.Timeout | undefined

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      void this.notifyOverdueTasks().catch((error: unknown) => {
        this.logger.error(
          'Failed to check overdue work tasks',
          error instanceof Error ? error.stack : JSON.stringify(error),
        )
      })
      void this.notifyLateStartTasks().catch((error: unknown) => {
        this.logger.error(
          'Failed to check late-start work tasks',
          error instanceof Error ? error.stack : JSON.stringify(error),
        )
      })
    }, 60_000)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  private workNameOf(taskType: TaskType) {
    return taskType === TaskType.SURVEY
      ? 'khảo sát'
      : taskType === TaskType.CUT_ALUMINUM
        ? 'cắt nhôm'
        : (DOOR_TASK_WORK_NAME[taskType] ?? 'công việc')
  }

  /** Task quá hạn hoàn thành (dueAt) */
  private async notifyOverdueTasks() {
    const now = new Date()
    const overdueTasks = await this.prisma.task.findMany({
      where: {
        taskType: { in: [TaskType.SURVEY, TaskType.CUT_ALUMINUM, ...DOOR_TASK_TYPES] },
        status: { not: TaskStatus.DONE },
        completedAt: null,
        dueAt: { lt: now },
        overdueNotifiedAt: null,
      },
      include: {
        project: { select: { id: true, code: true, name: true, status: true } },
        assignedTo: { select: { id: true, fullName: true } },
        door: { select: { id: true, code: true } },
      },
      orderBy: { dueAt: 'asc' },
    })

    for (const task of overdueTasks) {
      const claimed = await this.prisma.task.updateMany({
        where: {
          id: task.id,
          status: { not: TaskStatus.DONE },
          completedAt: null,
          dueAt: { lt: now },
          overdueNotifiedAt: null,
        },
        data: { overdueNotifiedAt: now },
      })
      if (claimed.count !== 1) continue

      try {
        const workName = this.workNameOf(task.taskType)
        const doorPart = task.door ? ` bộ cửa ${task.door.code}` : ''
        await this.notificationsService.sendToRoles([UserRole.SHOP_OWNER], {
          title: 'Công việc đã quá hạn',
          content: `Task ${workName}${doorPart} của ${task.project.code} do ${task.assignedTo.fullName} phụ trách đã quá hạn.`,
          type: NotificationType.TASK_OVERDUE,
          referenceType: 'Project',
          referenceId: task.projectId,
          metadata: {
            kind: 'OVERDUE',
            taskId: task.id,
            projectId: task.projectId,
            projectCode: task.project.code,
            projectStatus: task.project.status,
            taskType: task.taskType,
            doorId: task.doorId,
            doorCode: task.door?.code ?? null,
            assignedToId: task.assignedToId,
            assignedToName: task.assignedTo.fullName,
            dueAt: task.dueAt?.toISOString(),
          },
        })
      } catch (error) {
        await this.prisma.task.updateMany({
          where: { id: task.id, overdueNotifiedAt: now },
          data: { overdueNotifiedAt: null },
        })
        throw error
      }
    }
  }

  /**
   * Task đã quá giờ bắt đầu dự kiến (plannedStartAt) mà thợ vẫn chưa bấm bắt đầu.
   * Chỉ quét task CÓ LỊCH HẸN (đo, thi công, vệ sinh). Sản xuất (cắt nhôm, lắp khung) không có lịch hẹn khách
   * nên không báo. Task thi công / vệ sinh chỉ quét khi trạng thái dự án đã cho phép bắt đầu
   * (khớp ProjectsService.startWorkTask), để việc xếp lịch trước không bị báo oan.
   */
  private async notifyLateStartTasks() {
    const now = new Date()
    const lateTasks = await this.prisma.task.findMany({
      where: {
        status: TaskStatus.TODO,
        startedAt: null,
        completedAt: null,
        plannedStartAt: { lt: now },
        startOverdueNotifiedAt: null,
        // Sản xuất không có lịch hẹn khách: không báo "chưa bắt đầu đúng giờ"
        taskType: { notIn: NO_APPOINTMENT_TASK_TYPES },
        OR: [
          { taskType: TaskType.SURVEY },
          { taskType: TaskType.ON_SITE_INSTALLATION, project: { status: ProjectStatus.INSTALLING } },
          { taskType: TaskType.HANDOVER_CLEANING, project: { status: { in: CLEANING_PROJECT_STATUSES } } },
        ],
      },
      include: {
        project: { select: { id: true, code: true, name: true, status: true } },
        assignedTo: { select: { id: true, fullName: true } },
        door: { select: { id: true, code: true } },
      },
      orderBy: { plannedStartAt: 'asc' },
    })

    for (const task of lateTasks) {
      const claimed = await this.prisma.task.updateMany({
        where: {
          id: task.id,
          status: TaskStatus.TODO,
          startedAt: null,
          plannedStartAt: { lt: now },
          startOverdueNotifiedAt: null,
        },
        data: { startOverdueNotifiedAt: now },
      })
      if (claimed.count !== 1) continue

      try {
        const workName = this.workNameOf(task.taskType)
        const doorPart = task.door ? ` bộ cửa ${task.door.code}` : ''
        await this.notificationsService.sendToRoles([UserRole.SHOP_OWNER], {
          title: 'Thợ chưa bắt đầu đúng giờ',
          content: `Task ${workName}${doorPart} của ${task.project.code} do ${task.assignedTo.fullName} phụ trách đã quá giờ bắt đầu dự kiến nhưng chưa bắt đầu.`,
          type: NotificationType.TASK_OVERDUE,
          referenceType: 'Project',
          referenceId: task.projectId,
          metadata: {
            kind: 'LATE_START',
            taskId: task.id,
            projectId: task.projectId,
            projectCode: task.project.code,
            projectStatus: task.project.status,
            taskType: task.taskType,
            doorId: task.doorId,
            doorCode: task.door?.code ?? null,
            assignedToId: task.assignedToId,
            assignedToName: task.assignedTo.fullName,
            plannedStartAt: task.plannedStartAt?.toISOString(),
          },
        })
      } catch (error) {
        await this.prisma.task.updateMany({
          where: { id: task.id, startOverdueNotifiedAt: now },
          data: { startOverdueNotifiedAt: null },
        })
        throw error
      }
    }
  }
}
