import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common'
import { GlassOrderStatus, Prisma, ProjectStatus, QcItemStatus, TaskStatus, TaskType, UserRole } from '@prisma/client'
import { PrismaService } from '../../database/prisma.service'
import { NotificationsService } from '../notifications/notifications.service'
import { getAssignmentDurationMinutes } from '../projects/assignment-duration.util'
import { AssignDoorsDto } from './dto/assign-doors.dto'
import { CLEANING_PROJECT_STATUSES, DOOR_TASK_TYPES, isTaskOverdue } from './door-task.constants'

export type AssignKind = 'FRAME' | 'SITE' | 'CLEANING'

const INSTALLER_ROLE = UserRole.ON_SITE_INSTALLER

const KIND_CONFIG: Record<AssignKind, { taskType: TaskType; statuses: ProjectStatus[]; label: string }> = {
  FRAME: { taskType: TaskType.FRAME_ASSEMBLY, statuses: [ProjectStatus.MANUFACTURING], label: 'lắp khung' },
  SITE: {
    taskType: TaskType.ON_SITE_INSTALLATION,
    statuses: [ProjectStatus.READY_TO_SHIP, ProjectStatus.INSTALLING],
    label: 'thi công (khung + kính) tại công trình',
  },
  CLEANING: {
    taskType: TaskType.HANDOVER_CLEANING,
    statuses: CLEANING_PROJECT_STATUSES,
    label: 'vệ sinh bàn giao',
  },
}

const ASSIGN_AUDIT_ACTION: Record<AssignKind, string> = {
  FRAME: 'ASSIGN_DOOR_FRAME_ASSEMBLY',
  SITE: 'ASSIGN_DOOR_SITE_INSTALLATION',
  CLEANING: 'ASSIGN_DOOR_HANDOVER_CLEANING',
}

@Injectable()
export class DoorAssignmentsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    @Inject(forwardRef(() => NotificationsService))
    private readonly notificationsService?: NotificationsService,
  ) {}

  /**
   * project.assignedInstallers = các thợ đang có task theo bộ cửa.
   * Luôn suy ra từ Task, không giao tay, để các API xem theo project vẫn chạy đúng.
   */
  private async syncProjectInstallers(tx: Prisma.TransactionClient, projectId: string) {
    const rows = await tx.task.findMany({
      where: {
        projectId,
        doorId: { not: null },
        taskType: TaskType.ON_SITE_INSTALLATION,
      },
      select: { assignedToId: true },
      distinct: ['assignedToId'],
    })
    await tx.project.update({
      where: { id: projectId },
      data: { assignedInstallers: { set: rows.map((r) => ({ id: r.assignedToId })) } },
    })
  }

  // ---------------------------------------------------------------------------
  // CHỦ XƯỞNG GIAO VIỆC THEO TỪNG BỘ CỬA (nhiều thợ, mỗi bộ 1 thợ + 1 hạn)
  // ---------------------------------------------------------------------------
  async assign(projectId: string, kind: AssignKind, dto: AssignDoorsDto, ownerId: string) {
    const cfg = KIND_CONFIG[kind]

    const doorIds = dto.assignments.map((a) => a.doorId)
    if (new Set(doorIds).size !== doorIds.length) {
      throw new BadRequestException('Mỗi bộ cửa chỉ được giao cho 1 thợ trong cùng một lần gửi.')
    }

    const result = await this.prisma.$transaction(
      async (tx) => {
        const project = await tx.project.findUnique({
          where: { id: projectId },
          select: { id: true, code: true, status: true },
        })
        if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')
        if (!cfg.statuses.includes(project.status)) {
          throw new BadRequestException(
            `Chỉ giao việc ${cfg.label} khi dự án ở trạng thái ${cfg.statuses.join(' / ')} (hiện tại: ${project.status}).`,
          )
        }

        const doors = await tx.door.findMany({
          where: { projectId, id: { in: doorIds } },
          select: { id: true, code: true, frameQcStatus: true, siteQcStatus: true, handoverQcStatus: true },
        })
        if (doors.length !== doorIds.length) throw new BadRequestException('Có bộ cửa không thuộc dự án này.')
        const doorMap = new Map(doors.map((d) => [d.id, d]))

        for (const door of doors) {
          if (kind === 'FRAME') {
            if (door.frameQcStatus === QcItemStatus.PASSED) {
              throw new BadRequestException(`Bộ cửa ${door.code} đã QC khung đạt, không cần giao lắp khung nữa.`)
            }
            // Bộ phải có thanh nhôm và mọi thanh đã cắt + QC đạt thì mới ráp được
            const [total, notReady] = await Promise.all([
              tx.doorCutItem.count({ where: { projectId, doorId: door.id } }),
              tx.doorCutItem.count({
                where: {
                  projectId,
                  doorId: door.id,
                  OR: [{ isCut: false }, { qcStatus: { not: QcItemStatus.PASSED } }],
                },
              }),
            ])
            if (total === 0 || notReady > 0) {
              throw new BadRequestException(
                `Bộ cửa ${door.code} còn thanh nhôm chưa cắt hoặc chưa QC đạt, chưa giao lắp khung được.`,
              )
            }
          } else if (kind === 'SITE') {
            if (door.frameQcStatus !== QcItemStatus.PASSED) {
              throw new BadRequestException(`Bộ cửa ${door.code} chưa QC khung đạt, chưa thể giao thi công.`)
            }
            if (door.siteQcStatus === QcItemStatus.PASSED) {
              throw new BadRequestException(`Bộ cửa ${door.code} đã nghiệm thu lắp đặt đạt.`)
            }
          } else {
            // CLEANING: chỉ giao vệ sinh khi bộ cửa đã nghiệm thu lắp đặt đạt và chưa vệ sinh đạt
            if (door.siteQcStatus !== QcItemStatus.PASSED) {
              throw new BadRequestException(
                `Bộ cửa ${door.code} chưa nghiệm thu lắp đặt đạt, chưa thể giao vệ sinh bàn giao.`,
              )
            }
            if (door.handoverQcStatus === QcItemStatus.PASSED) {
              throw new BadRequestException(`Bộ cửa ${door.code} đã nghiệm thu vệ sinh đạt.`)
            }
          }
        }

        const installerIds = [...new Set(dto.assignments.map((a) => a.installerId))]
        const installers = await tx.user.findMany({
          where: { id: { in: installerIds }, role: INSTALLER_ROLE, isActive: true },
          select: { id: true, fullName: true },
        })
        if (installers.length !== installerIds.length) {
          throw new BadRequestException('Có thợ không tồn tại, không hoạt động hoặc sai role.')
        }
        const installerMap = new Map(installers.map((u) => [u.id, u]))

        const assignedAt = new Date()
        const tasks = []
        const assignmentAudit: {
          doorCode: string
          installerName: string
          previousInstallerId: string | null
          previousInstallerName: string | null
          taskId: string | null
          durationHours: number
          durationMinutes: number
        }[] = []
        for (const item of dto.assignments) {
          const door = doorMap.get(item.doorId)
          const durationMinutes = getAssignmentDurationMinutes(item)
          const durationHours = durationMinutes / 60

          const latest = await tx.task.findFirst({
            where: { projectId, doorId: item.doorId, taskType: cfg.taskType },
            orderBy: { assignedAt: 'desc' },
            include: { assignedTo: { select: { id: true, fullName: true } } },
          })

          if (latest) {
            if (latest.status === TaskStatus.DONE) {
              throw new ConflictException(`Bộ cửa ${door.code}: việc ${cfg.label} đã hoàn thành.`)
            }
            // Chỉ đổi người / gia hạn khi chưa bắt đầu hoặc đang chờ làm lại
            const canReassign =
              (latest.status === TaskStatus.TODO && !latest.startedAt) || latest.status === TaskStatus.REWORK
            if (!canReassign) {
              throw new ConflictException(`Bộ cửa ${door.code}: thợ đã bắt đầu làm, không thể đổi người hoặc gia hạn.`)
            }
            const dueAt = new Date(assignedAt.getTime() + durationMinutes * 60_000)
            const updated = await tx.task.updateMany({
              where: {
                id: latest.id,
                assignedToId: latest.assignedToId,
                status: latest.status,
                startedAt: latest.startedAt,
              },
              data: {
                assignedToId: item.installerId,
                assignedAt,
                dueAt,
                overdueNotifiedAt: null,
              },
            })
            if (updated.count !== 1) {
              throw new ConflictException(`Bộ cửa ${door.code}: task vừa thay đổi, hãy tải lại.`)
            }
            const reassignedTask = await tx.task.findUniqueOrThrow({ where: { id: latest.id } })
            tasks.push(reassignedTask)
            assignmentAudit.push({
              doorCode: door.code,
              installerName: installerMap.get(item.installerId)?.fullName,
              previousInstallerId: latest.assignedTo.id,
              previousInstallerName: latest.assignedTo.fullName,
              taskId: latest.id,
              durationHours,
              durationMinutes,
            })
            await tx.auditLog.create({
              data: {
                userId: ownerId,
                action: 'REASSIGN_DOOR_WORK_TASK',
                targetEntity: 'Task',
                targetId: latest.id,
                metaData: {
                  projectId,
                  doorId: door.id,
                  doorCode: door.code,
                  taskType: cfg.taskType,
                  previousAssignedToId: latest.assignedTo.id,
                  assignedToId: item.installerId,
                  status: latest.status,
                  dueAt: dueAt.toISOString(),
                },
              },
            })
          } else {
            const dueAt = new Date(assignedAt.getTime() + durationMinutes * 60_000)
            const createdTask = await tx.task.create({
              data: {
                projectId,
                doorId: item.doorId,
                assignedToId: item.installerId,
                taskType: cfg.taskType,
                status: TaskStatus.TODO,
                assignedAt,
                dueAt,
              },
            })
            tasks.push(createdTask)
            assignmentAudit.push({
              doorCode: door.code,
              installerName: installerMap.get(item.installerId)?.fullName,
              previousInstallerId: null,
              previousInstallerName: null,
              taskId: createdTask.id,
              durationHours,
              durationMinutes,
            })
          }
        }

        await this.syncProjectInstallers(tx, projectId)

        // Giao vệ sinh đầu tiên: dự án đã QC lắp đặt đạt hết thì sang HANDING_OVER
        let projectStatus: ProjectStatus = project.status
        if (kind === 'CLEANING' && project.status === ProjectStatus.QC_PASSED) {
          const moved = await tx.project.updateMany({
            where: { id: projectId, status: ProjectStatus.QC_PASSED },
            data: { status: ProjectStatus.HANDING_OVER },
          })
          if (moved.count === 1) projectStatus = ProjectStatus.HANDING_OVER
        }

        await tx.auditLog.create({
          data: {
            userId: ownerId,
            action: ASSIGN_AUDIT_ACTION[kind],
            targetEntity: 'Project',
            targetId: projectId,
            metaData: {
              assignments: assignmentAudit,
              projectStatus,
            },
          },
        })

        return { projectCode: project.code, installerIds, tasks }
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )

    for (const userId of result.installerIds) {
      void this.notificationsService
        ?.notifyProjectAssigned({ userId, role: INSTALLER_ROLE, projectCode: result.projectCode, projectId })
        .catch(() => undefined)
    }

    return { message: `Đã giao ${result.tasks.length} bộ cửa (${cfg.label})`, tasks: result.tasks }
  }

  // ---------------------------------------------------------------------------
  // CHỦ XƯỞNG / QC XEM TỪNG BỘ CỬA ĐANG GIAO CHO AI
  // ---------------------------------------------------------------------------
  async listByProject(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, code: true, status: true },
    })
    if (!project) throw new NotFoundException('Không tìm thấy hồ sơ công trình')

    const [doors, tasks] = await Promise.all([
      this.prisma.door.findMany({
        where: { projectId },
        orderBy: { code: 'asc' },
        select: {
          id: true,
          code: true,
          doorType: true,
          frameQcStatus: true,
          siteQcStatus: true,
          handoverQcStatus: true,
        },
      }),
      this.prisma.task.findMany({
        where: {
          projectId,
          doorId: { not: null },
          taskType: { in: DOOR_TASK_TYPES },
        },
        orderBy: { assignedAt: 'desc' },
        include: { assignedTo: { select: { id: true, fullName: true, phone: true } } },
      }),
    ])

    const now = new Date()
    const pick = (doorId: string, type: TaskType) => {
      const t = tasks.find((x) => x.doorId === doorId && x.taskType === type)
      return t ? { ...t, isOverdue: isTaskOverdue(t, now) } : null
    }

    const rows = doors.map((d) => ({
      ...d,
      frameAssembly: pick(d.id, TaskType.FRAME_ASSEMBLY),
      siteInstallation: pick(d.id, TaskType.ON_SITE_INSTALLATION),
      cleaning: pick(d.id, TaskType.HANDOVER_CLEANING),
    }))

    return {
      project,
      summary: {
        totalDoors: rows.length,
        frameUnassigned: rows.filter((r) => !r.frameAssembly && r.frameQcStatus !== QcItemStatus.PASSED).length,
        siteUnassigned: rows.filter((r) => !r.siteInstallation).length,
        // Bộ đã nghiệm thu lắp đặt đạt, chưa vệ sinh đạt và chưa giao ai
        cleaningUnassigned: rows.filter(
          (r) => r.siteQcStatus === QcItemStatus.PASSED && r.handoverQcStatus !== QcItemStatus.PASSED && !r.cleaning,
        ).length,
      },
      doors: rows,
    }
  }

  // ---------------------------------------------------------------------------
  // THỢ XEM VIỆC CỦA MÌNH (chỉ bộ cửa được giao cho mình)
  // ---------------------------------------------------------------------------
  async myTasks(userId: string, projectId?: string) {
    const tasks = await this.prisma.task.findMany({
      where: {
        assignedToId: userId,
        doorId: { not: null },
        taskType: { in: DOOR_TASK_TYPES },
        ...(projectId && { projectId }),
      },
      orderBy: [{ dueAt: 'asc' }],
      include: {
        door: {
          select: {
            id: true,
            code: true,
            doorType: true,
            rawWidth: true,
            rawHeight: true,
            frameQcStatus: true,
            siteQcStatus: true,
            handoverQcStatus: true,
          },
        },
        project: { select: { id: true, code: true, name: true, status: true, clientAddress: true } },
      },
    })
    const now = new Date()
    return tasks.map((t) => ({ ...t, isOverdue: isTaskOverdue(t, now) }))
  }

  // ---------------------------------------------------------------------------
  // THỢ THI CÔNG BÁO XONG 1 BỘ CỬA (khung + kính). Lắp khung dùng markDoorAssembled.
  // ---------------------------------------------------------------------------
  async completeSiteTask(taskId: string, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const task = await tx.task.findUnique({
        where: { id: taskId },
        include: { door: { select: { id: true, code: true } }, project: { select: { code: true, status: true } } },
      })
      if (!task || task.taskType !== TaskType.ON_SITE_INSTALLATION || !task.doorId) {
        throw new NotFoundException('Không tìm thấy task thi công')
      }
      if (task.assignedToId !== userId) throw new ForbiddenException('Task này không được giao cho bạn.')
      if (task.status !== TaskStatus.IN_PROGRESS) {
        throw new BadRequestException('Bạn cần bấm bắt đầu task trước khi báo hoàn thành.')
      }
      if (task.project.status !== ProjectStatus.INSTALLING) {
        throw new BadRequestException('Chỉ báo hoàn thành khi dự án đang ở INSTALLING.')
      }

      // Bộ cửa = khung + kính: kính của bộ này phải đã về (QC kính đạt) mới vào kính được
      const glass = await tx.doorGlassItem.findMany({
        where: { projectId: task.projectId, doorId: task.doorId },
        select: { id: true, glassLabel: true, status: true },
      })
      if (glass.length === 0) throw new BadRequestException(`Bộ cửa ${task.door?.code} chưa có kính nào được đặt.`)
      const undelivered = glass.filter((g) => g.status !== GlassOrderStatus.DELIVERED)
      if (undelivered.length > 0) {
        throw new BadRequestException(
          `Bộ cửa ${task.door?.code} còn kính chưa về: ${undelivered.map((g) => g.glassLabel).join(', ')}`,
        )
      }

      const completedAt = new Date()
      const durationSeconds = task.startedAt
        ? Math.max(0, Math.floor((completedAt.getTime() - task.startedAt.getTime()) / 1000))
        : task.durationSeconds

      const updated = await tx.task.updateMany({
        where: { id: taskId, assignedToId: userId, status: TaskStatus.IN_PROGRESS },
        data: { status: TaskStatus.DONE, completedAt, completedQuota: 1, durationSeconds },
      })
      if (updated.count !== 1) throw new ConflictException('Task vừa thay đổi, hãy tải lại.')

      await tx.doorGlassItem.updateMany({
        where: { projectId: task.projectId, doorId: task.doorId },
        data: { isInstalled: true },
      })
      // Bộ từng bị QC trả về: làm lại xong thì về PENDING chờ QC chấm lại
      await tx.door.update({
        where: { id: task.doorId },
        data: { siteQcStatus: QcItemStatus.PENDING, siteQcFailReason: null },
      })

      const isLate = !!task.dueAt && completedAt > task.dueAt
      await tx.auditLog.create({
        data: {
          userId,
          action: 'COMPLETE_DOOR_SITE_INSTALLATION',
          targetEntity: 'Door',
          targetId: task.doorId,
          metaData: { projectId: task.projectId, doorCode: task.door?.code, durationSeconds, isLate },
        },
      })

      return {
        message: `Đã báo thi công xong bộ cửa ${task.door?.code} (khung + kính), chờ QC nghiệm thu.`,
        taskId,
        durationSeconds,
        isLate,
      }
    })
  }

  // ---------------------------------------------------------------------------
  // THỢ BÁO ĐÃ VỆ SINH XONG 1 BỘ CỬA, CHỜ QC NGHIỆM THU VỆ SINH
  // ---------------------------------------------------------------------------
  async completeCleaningTask(taskId: string, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const task = await tx.task.findUnique({
        where: { id: taskId },
        include: {
          door: { select: { id: true, code: true, siteQcStatus: true, handoverQcStatus: true } },
          project: { select: { code: true, status: true } },
        },
      })
      if (!task || task.taskType !== TaskType.HANDOVER_CLEANING || !task.doorId) {
        throw new NotFoundException('Không tìm thấy task vệ sinh bàn giao')
      }
      if (task.assignedToId !== userId) throw new ForbiddenException('Task này không được giao cho bạn.')
      if (task.status !== TaskStatus.IN_PROGRESS) {
        throw new BadRequestException('Bạn cần bấm bắt đầu task trước khi báo hoàn thành.')
      }
      if (!CLEANING_PROJECT_STATUSES.includes(task.project.status)) {
        throw new BadRequestException(
          `Chỉ báo hoàn thành vệ sinh khi dự án ở ${CLEANING_PROJECT_STATUSES.join(' / ')} (hiện tại: ${task.project.status}).`,
        )
      }
      if (task.door?.siteQcStatus !== QcItemStatus.PASSED) {
        throw new BadRequestException(`Bộ cửa ${task.door?.code} chưa nghiệm thu lắp đặt đạt.`)
      }

      const completedAt = new Date()
      const durationSeconds = task.startedAt
        ? Math.max(0, Math.floor((completedAt.getTime() - task.startedAt.getTime()) / 1000))
        : task.durationSeconds

      const updated = await tx.task.updateMany({
        where: { id: taskId, assignedToId: userId, status: TaskStatus.IN_PROGRESS },
        data: { status: TaskStatus.DONE, completedAt, completedQuota: 1, durationSeconds },
      })
      if (updated.count !== 1) throw new ConflictException('Task vừa thay đổi, hãy tải lại.')

      // Báo xong (kể cả làm lại sau khi QC trả về): về PENDING chờ QC chấm lại
      await tx.door.update({
        where: { id: task.doorId },
        data: { handoverQcStatus: QcItemStatus.PENDING, handoverQcFailReason: null },
      })

      const isLate = !!task.dueAt && completedAt > task.dueAt
      await tx.auditLog.create({
        data: {
          userId,
          action: 'COMPLETE_DOOR_HANDOVER_CLEANING',
          targetEntity: 'Door',
          targetId: task.doorId,
          metaData: { projectId: task.projectId, doorCode: task.door?.code, durationSeconds, isLate },
        },
      })

      return {
        message: `Đã báo vệ sinh xong bộ cửa ${task.door?.code}, chờ QC nghiệm thu vệ sinh.`,
        taskId,
        durationSeconds,
        isLate,
      }
    })
  }
}
