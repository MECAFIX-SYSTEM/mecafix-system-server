import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { InstallationAssignmentService } from './installationassignment.service'

const SCAN_INTERVAL_MS = 30 * 60_000

/** Quét mỗi 30 phút: nhắc / vàng / đỏ cho dự án chưa có lịch thi công chính thức */
@Injectable()
export class InstallScheduleReminderMonitor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InstallScheduleReminderMonitor.name)
  private timer: NodeJS.Timeout | undefined

  constructor(private readonly service: InstallationAssignmentService) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      void this.service.scanScheduleReminders().catch((error: unknown) => {
        this.logger.error(
          'Failed to scan install schedule reminders',
          error instanceof Error ? error.stack : JSON.stringify(error),
        )
      })
    }, SCAN_INTERVAL_MS)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }
}
