import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { InstallationAssignmentService } from './installationassignment.service'
import { ProductionAssignmentService } from './productionassignment.service'
import { ShiftCloseService } from './shift-close.service'

/** Nhắc lịch thi công + cảnh báo "tới ngày mà chưa xuất xưởng" */
const REMINDER_INTERVAL_MS = 30 * 60_000
/** Bù sản xuất: thợ nào rảnh (không vướng lịch hẹn khách) thì tự điền vào chỗ còn thiếu */
const TOP_UP_INTERVAL_MS = 10 * 60_000
/** Kiểm tra tới giờ chốt ca chưa (mỗi ngày chạy 1 lần, idempotent) */
const SHIFT_CLOSE_INTERVAL_MS = 5 * 60_000

@Injectable()
export class InstallScheduleReminderMonitor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InstallScheduleReminderMonitor.name)
  private reminderTimer: NodeJS.Timeout | undefined
  private topUpTimer: NodeJS.Timeout | undefined
  private shiftTimer: NodeJS.Timeout | undefined
  private topUpRunning = false

  constructor(
    private readonly installService: InstallationAssignmentService,
    private readonly productionService: ProductionAssignmentService,
    private readonly shiftCloseService: ShiftCloseService,
  ) {}

  onModuleInit() {
    this.reminderTimer = setInterval(() => {
      void this.installService.scanScheduleReminders().catch((error: unknown) => {
        this.logger.error(
          'Failed to scan install schedule reminders',
          error instanceof Error ? error.stack : JSON.stringify(error),
        )
      })
    }, REMINDER_INTERVAL_MS)
    this.reminderTimer.unref()

    this.topUpTimer = setInterval(() => {
      if (this.topUpRunning) return // lần trước chưa xong thì bỏ lượt, tránh chạy chồng
      this.topUpRunning = true
      void this.productionService
        .topUpAll()
        .catch((error: unknown) => {
          this.logger.error(
            'Failed to top up production assignments',
            error instanceof Error ? error.stack : JSON.stringify(error),
          )
        })
        .finally(() => {
          this.topUpRunning = false
        })
    }, TOP_UP_INTERVAL_MS)
    this.topUpTimer.unref()

    // Tự chốt ca khi hết giờ làm. Tắt bằng biến môi trường SHIFT_CLOSE_AUTO=false (VD lúc demo)
    if (process.env.SHIFT_CLOSE_AUTO !== 'false') {
      this.shiftTimer = setInterval(() => {
        void this.shiftCloseService.runIfDue().catch((error: unknown) => {
          this.logger.error('Failed to close shift', error instanceof Error ? error.stack : JSON.stringify(error))
        })
      }, SHIFT_CLOSE_INTERVAL_MS)
      this.shiftTimer.unref()
    }
  }

  onModuleDestroy() {
    if (this.reminderTimer) clearInterval(this.reminderTimer)
    if (this.topUpTimer) clearInterval(this.topUpTimer)
    if (this.shiftTimer) clearInterval(this.shiftTimer)
  }
}
