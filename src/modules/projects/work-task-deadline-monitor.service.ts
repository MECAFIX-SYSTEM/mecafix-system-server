import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { TaskStatus, TaskType, UserRole } from '@prisma/client'
import { PrismaService } from '../../database/prisma.service'
import { NotificationsService } from '../notifications/notifications.service'
import { NotificationType } from '../notifications/schemas/notification.schema'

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
    }, 60_000)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  private async notifyOverdueTasks() {
    const now = new Date()
    const overdueTasks = await this.prisma.task.findMany({
      where: {
        taskType: { in: [TaskType.SURVEY, TaskType.CUT_ALUMINUM] },
        status: { notIn: [TaskStatus.DONE, TaskStatus.CANCELLED] },
        completedAt: null,
        dueAt: { lt: now },
        overdueNotifiedAt: null,
      },
      include: {
        project: { select: { id: true, code: true, name: true, status: true } },
        assignedTo: { select: { id: true, fullName: true } },
      },
      orderBy: { dueAt: 'asc' },
    })

    for (const task of overdueTasks) {
      const claimed = await this.prisma.task.updateMany({
        where: {
          id: task.id,
          status: { notIn: [TaskStatus.DONE, TaskStatus.CANCELLED] },
          completedAt: null,
          dueAt: { lt: now },
          overdueNotifiedAt: null,
        },
        data: { overdueNotifiedAt: now },
      })
      if (claimed.count !== 1) continue

      try {
        const workName = task.taskType === TaskType.SURVEY ? 'khảo sát' : 'cắt nhôm'
        await this.notificationsService.sendToRoles([UserRole.SHOP_OWNER], {
          title: 'Công việc đã quá hạn',
          content: `Task ${workName} của ${task.project.code} do ${task.assignedTo.fullName} phụ trách đã quá hạn.`,
          type: NotificationType.TASK_OVERDUE,
          referenceType: 'Project',
          referenceId: task.projectId,
          metadata: {
            taskId: task.id,
            projectId: task.projectId,
            projectCode: task.project.code,
            projectStatus: task.project.status,
            taskType: task.taskType,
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
}
