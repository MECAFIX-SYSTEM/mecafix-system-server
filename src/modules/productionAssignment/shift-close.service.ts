/**
 * shift-close.service.ts - CHỐT CA CUỐI NGÀY (Bước 7)
 *
 *  - Xưởng (CUT_ALUMINUM, FRAME_ASSEMBLY): việc xưởng không có khung giờ riêng từng task nên không dời ca.
 *  - Thi công (ON_SITE_INSTALLATION): dự án INSTALLING, task IN_PROGRESS / REWORK -> TODO, startedAt = null,
 *    cộng dồn giờ làm đã làm, báo chủ xưởng (cảnh báo đỏ) để chọn ngày thi công mới.
 *  - Đo (SURVEY): ca đo hôm nay còn dở thì nhắc chủ xưởng, không khóa nút nộp.
 */
import { Inject, Injectable, Logger, Optional, forwardRef } from '@nestjs/common'
import { ProjectStatus, TaskStatus, TaskType, UserRole } from '@prisma/client'
import { PrismaService } from '../../database/prisma.service'
import { ACTIVE_TASK_STATUSES, startOfVnDay } from '../door-assignments/door-task.constants'
import { NotificationsService } from '../notifications/notifications.service'
import { NotificationType } from '../notifications/schemas/notification.schema'
import { AutoAssignmentConfigService } from '../system-config/autoassignmentconfig.service'
import { WorkHours, hhmmToMinutes, workingSecondsBetween } from './working-time.util'

const MINUTE_MS = 60_000
const DAY_MS = 86_400_000
const MAX_LINES_IN_MESSAGE = 5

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
    // Việc xưởng không có khung giờ riêng từng task nên không dời ca
    const workshop = { moved: 0, notified: 0 }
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
