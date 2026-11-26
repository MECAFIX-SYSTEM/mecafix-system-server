/**
- shift-close.service.ts - CHỐT CA CUỐI NGÀY (Bước 7)
 *
-  - Xưởng (CUT_ALUMINUM, FRAME_ASSEMBLY): việc IN_PROGRESS / REWORK / TODO được dời sang giờ vào ca NGÀY MAI,
-    nối tiếp theo từng thợ.
-      + TODO / REWORK: chỉ xét khi plannedStartAt <= now.
-      + IN_PROGRESS  : luôn xét (kể cả thợ bấm làm sớm khi plannedStartAt còn ở ngày mai), lọc theo startedAt <= now.
-    Chạy lại không chọn trùng (plannedStartAt > now sau khi dời).
-  - Thi công (ON_SITE_INSTALLATION): dự án INSTALLING, task IN_PROGRESS / REWORK -> TODO, startedAt = null,
-    cộng dồn giờ làm đã làm, báo chủ xưởng (cảnh báo đỏ) để chọn ngày thi công mới.
-  - Đo (SURVEY): ca đo hôm nay còn dở thì nhắc chủ xưởng, không khóa nút nộp.
 */
import { Inject, Injectable, Logger, Optional, forwardRef } from '@nestjs/common'
import { ProjectStatus, TaskStatus, TaskType, UserRole } from '@prisma/client'
import { PrismaService } from '../../database/prisma.service'
import { fmtVn, rangesOverlap, taskStart } from '../door-assignments/door-assignment-schedule.util'
import { ACTIVE_TASK_STATUSES, startOfVnDay } from '../door-assignments/door-task.constants'
import { NotificationsService } from '../notifications/notifications.service'
import { NotificationType } from '../notifications/schemas/notification.schema'
import { AutoAssignmentConfigService } from '../system-config/autoassignmentconfig.service'
import {
  WorkHours,
  addWorkingMinutes,
  hhmmToMinutes,
  nextWorkdayStart,
  snapToWork,
  workingMinutesBetween,
  workingSecondsBetween,
} from './working-time.util'

const MINUTE_MS = 60_000
const DAY_MS = 86_400_000
const MIN_REMAINING_MINUTES = 30
const MAX_LINES_IN_MESSAGE = 5
const WORKSHOP_TYPES: TaskType[] = [TaskType.CUT_ALUMINUM, TaskType.FRAME_ASSEMBLY]

@Injectable()
export class ShiftCloseService {
  private readonly logger = new Logger(ShiftCloseService.name)
  private lastAutoRunDay: number | null = null

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: AutoAssignmentConfigService,
    @Optional()
    @Inject(forwardRef(() => NotificationsService))
    private readonly notificationsService?: NotificationsService,
  ) {}

  /** Chốt ca. `now` để demo / test giả lập thời điểm. */
  async closeShift(now = new Date()) {
    const cfg = await this.configService.get()
    const wh: WorkHours = { workDayStart: cfg.workDayStart, workDayEnd: cfg.workDayEnd }
    const workshop = await this.closeWorkshop(now, wh)
    const site = await this.closeSite(now, wh)
    const survey = await this.remindSurvey(now)
    return { workshop, site, survey }
  }

  /** Monitor gọi mỗi vài phút: tới giờ hết ca và hôm nay chưa chạy thì chốt ca (idempotent nên chạy lại an toàn) */
  async runIfDue(now = new Date()) {
    const cfg = await this.configService.get()
    const dayStart = startOfVnDay(now).getTime()
    const closeAt = dayStart + hhmmToMinutes(cfg.workDayEnd) * MINUTE_MS
    if (now.getTime() < closeAt || this.lastAutoRunDay === dayStart) return null
    this.lastAutoRunDay = dayStart
    return this.closeShift(now)
  }

  private async notifyOwner(input: {
    title: string
    content: string
    referenceId: string
    metadata: Record<string, unknown>
  }): Promise<boolean> {
    if (!this.notificationsService) return false
    try {
      await this.notificationsService.sendToRoles([UserRole.SHOP_OWNER], {
        title: input.title,
        content: input.content,
        type: NotificationType.TASK_OVERDUE,
        referenceType: 'Project',
        referenceId: input.referenceId,
        metadata: input.metadata,
      })
      return true
    } catch (error) {
      this.logger.error('Không gửi được thông báo chốt ca', error instanceof Error ? error.stack : '')
      return false
    }
  }

  // ---------------------------------------------------------------------------
  // 1. XƯỞNG
  // ---------------------------------------------------------------------------
  private async closeWorkshop(now: Date, wh: WorkHours) {
    const tasks = await this.prisma.task.findMany({
      // [SỬA] Trước đây: status in [IN_PROGRESS, REWORK, TODO] và plannedStartAt <= now cho cả 3.
      // Giờ: IN_PROGRESS luôn xét (thợ bấm làm sớm thì plannedStartAt còn ở ngày mai vẫn bị bắt).
      where: {
        taskType: { in: WORKSHOP_TYPES },
        dueAt: { not: null },
        plannedStartAt: { not: null },
        OR: [
          { status: { in: [TaskStatus.TODO, TaskStatus.REWORK] }, plannedStartAt: { lte: now } },
          { status: TaskStatus.IN_PROGRESS, startedAt: { not: null, lte: now } },
        ],
      },
      include: { project: { select: { id: true, code: true } }, door: { select: { code: true } } },
      orderBy: { plannedStartAt: 'asc' },
    })
    if (tasks.length === 0) return { moved: 0, notified: 0 }

    const movedIds = tasks.map((t) => t.id)
    const workerIds = [...new Set(tasks.map((t) => t.assignedToId))]
    // Việc khác của các thợ này (không bị dời): để phát hiện trùng lịch sáng mai
    const others = await this.prisma.task.findMany({
      where: {
        assignedToId: { in: workerIds },
        status: { in: ACTIVE_TASK_STATUSES },
        dueAt: { not: null },
        id: { notIn: movedIds },
      },
      select: { assignedToId: true, taskType: true, plannedStartAt: true, assignedAt: true, dueAt: true },
    })

    const tomorrow = nextWorkdayStart(now, wh)
    const cursor = new Map<string, Date>() // thợ -> giờ kết thúc việc vừa dời (để nối tiếp, không chồng nhau)
    const conflicts: string[] = []
    let moved = 0
    let firstProjectId = ''

    for (const t of tasks) {
      if (!t.plannedStartAt || !t.dueAt) continue
      const estimated = Math.max(workingMinutesBetween(t.plannedStartAt, t.dueAt, wh), MIN_REMAINING_MINUTES)
      const workedSeconds =
        t.status === TaskStatus.IN_PROGRESS && t.startedAt ? workingSecondsBetween(t.startedAt, now, wh) : 0
      const remaining =
        workedSeconds > 0 ? Math.max(estimated - Math.round(workedSeconds / 60), MIN_REMAINING_MINUTES) : estimated

      const prev = cursor.get(t.assignedToId)
      const start = prev && prev.getTime() > tomorrow.getTime() ? snapToWork(prev, wh) : tomorrow
      const end = addWorkingMinutes(start, remaining, wh)
      cursor.set(t.assignedToId, end)

      const clash = others.some(
        (o) =>
          o.assignedToId === t.assignedToId &&
          !!o.dueAt &&
          !(o.taskType === TaskType.FRAME_ASSEMBLY && t.taskType === TaskType.FRAME_ASSEMBLY) &&
          rangesOverlap(start, end, taskStart(o), o.dueAt),
      )
      if (clash) {
        conflicts.push(`${t.project.code}${t.door ? ` bộ ${t.door.code}` : ''} (${fmtVn(start)} - ${fmtVn(end)})`)
      }

      const res = await this.prisma.task.updateMany({
        where: { id: t.id, status: t.status },
        data: {
          plannedStartAt: start,
          dueAt: end,
          overdueNotifiedAt: null,
          startOverdueNotifiedAt: null,
          ...(workedSeconds > 0 && { startedAt: now, durationSeconds: { increment: workedSeconds } }),
        },
      })
      if (res.count === 1) {
        moved += 1
        if (!firstProjectId) firstProjectId = t.project.id
      }
    }

    let notified = 0
    if (conflicts.length > 0) {
      const shown = conflicts.slice(0, MAX_LINES_IN_MESSAGE).join('; ')
      const more =
        conflicts.length > MAX_LINES_IN_MESSAGE ? ` và ${conflicts.length - MAX_LINES_IN_MESSAGE} việc khác` : ''
      const ok = await this.notifyOwner({
        title: 'Chốt ca: việc dời sang mai bị trùng lịch',
        content: `Sau khi dời việc xưởng sang sáng mai, ${conflicts.length} việc trùng giờ với việc khác của cùng thợ: ${shown}${more}. Hãy xử lý tay.`,
        referenceId: firstProjectId,
        metadata: { kind: 'SHIFT_CLOSE_WORKSHOP_CONFLICT', count: conflicts.length },
      })
      if (ok) notified += 1
    }
    return { moved, notified }
  }

  // ---------------------------------------------------------------------------
  // 2. THI CÔNG
  // ---------------------------------------------------------------------------
  private async closeSite(now: Date, wh: WorkHours) {
    const endOfToday = new Date(startOfVnDay(now).getTime() + DAY_MS)
    const tasks = await this.prisma.task.findMany({
      where: {
        taskType: TaskType.ON_SITE_INSTALLATION,
        doorId: { not: null },
        status: { in: [TaskStatus.IN_PROGRESS, TaskStatus.REWORK] },
        project: { status: ProjectStatus.INSTALLING, installScheduledAt: { not: null, lt: endOfToday } },
      },
      include: { project: { select: { id: true, code: true } }, door: { select: { code: true } } },
    })

    const byProject = new Map<string, { code: string; doors: string[] }>()
    let revertedToTodo = 0

    for (const t of tasks) {
      // IN_PROGRESS có startedAt: cộng giờ làm đã làm. REWORK chưa bấm lại: không có phiên nào đang chạy
      const worked =
        t.status === TaskStatus.IN_PROGRESS && t.startedAt ? workingSecondsBetween(t.startedAt, now, wh) : 0
      const res = await this.prisma.task.updateMany({
        where: { id: t.id, status: t.status },
        data: {
          status: TaskStatus.TODO,
          startedAt: null, // syncPendingSiteTasks chỉ dời task TODO có startedAt = null
          startOverdueNotifiedAt: null,
          ...(worked > 0 && { durationSeconds: { increment: worked } }),
        },
      })
      if (res.count !== 1) continue
      revertedToTodo += 1
      const g = byProject.get(t.project.id) ?? { code: t.project.code, doors: [] }
      if (t.door?.code) g.doors.push(t.door.code)
      byProject.set(t.project.id, g)
    }

    let redAlerts = 0
    for (const [projectId, g] of byProject) {
      const ok = await this.notifyOwner({
        title: 'KHẨN: Hết ca, thi công còn dở dang',
        content:
          `Dự án ${g.code} hết ca mà còn ${g.doors.length} bộ thi công chưa xong (${g.doors.slice(0, MAX_LINES_IN_MESSAGE).join(', ')}). ` +
          'Việc đã chuyển về chờ làm. Vào mục "Chờ dời lịch thi công" để chọn ngày thi công mới.',
        referenceId: projectId,
        metadata: { kind: 'SITE_SHIFT_CLOSED_RED', projectId, projectCode: g.code, doors: g.doors },
      })
      if (ok) redAlerts += 1
    }
    return { revertedToTodo, redAlerts }
  }

  // ---------------------------------------------------------------------------
  // 3. ĐO
  // ---------------------------------------------------------------------------
  private async remindSurvey(now: Date) {
    const dayStart = startOfVnDay(now)
    const tasks = await this.prisma.task.findMany({
      where: {
        taskType: TaskType.SURVEY,
        status: { in: ACTIVE_TASK_STATUSES },
        plannedStartAt: { gte: dayStart, lt: new Date(dayStart.getTime() + DAY_MS) },
      },
      include: { project: { select: { id: true, code: true } } },
    })
    if (tasks.length === 0) return { reminded: 0 }

    const codes = [...new Set(tasks.map((t) => t.project.code))]
    const ok = await this.notifyOwner({
      title: 'Hết ca: còn ca đo chưa xong',
      content: `Hôm nay còn ${codes.length} dự án chưa hoàn tất ca đo: ${codes.slice(0, MAX_LINES_IN_MESSAGE).join(', ')}. Hãy kiểm tra với thợ đo.`,
      referenceId: tasks[0].project.id,
      metadata: { kind: 'SHIFT_CLOSE_SURVEY_REMINDER', projectCodes: codes },
    })
    return { reminded: ok ? codes.length : 0 }
  }
}
