/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion */
import { BadRequestException, Injectable, Logger } from '@nestjs/common'
import { ModuleRef } from '@nestjs/core'
import { ProjectStatus, TaskStatus, TaskType } from '@prisma/client'
import { PrismaService } from '../../database/prisma.service'
import { fmtVn } from '../door-assignments/door-assignment-schedule.util'
import { hhmmToMinutes } from '../productionAssignment/working-time.util'
import {
  AUTO_ASSIGNMENT_CONFIG_ID,
  AUTO_ASSIGNMENT_CONFIG_KEYS,
  AutoAssignmentConfigValues,
  DEFAULT_AUTO_ASSIGNMENT_CONFIG,
} from './auto-assignment-config.defaults'
import { buildConfigWarnings, checkSlotFitsWorkDay, getShiftState } from './auto-assignment.calculator'
import { UpdateAutoAssignmentConfigDto } from './dto/update-auto-assignment-config.dto'

/** Đổi các thông số này thì phải dời việc chưa bắt đầu và chạy lại phân công cho dự án còn thiếu */
const HOURS_KEYS: (keyof AutoAssignmentConfigValues)[] = ['workDayStart', 'workDayEnd', 'shiftEndWarningMinutes']

@Injectable()
export class AutoAssignmentConfigService {
  private readonly logger = new Logger(AutoAssignmentConfigService.name)

  constructor(
    private readonly prisma: PrismaService,
    /** Lấy ProductionAssignmentService lười (lúc cần) để không bị vòng phụ thuộc giữa 2 module */
    private readonly moduleRef: ModuleRef,
  ) {}

  private pick(row: Record<string, unknown>): AutoAssignmentConfigValues {
    const out: Record<string, unknown> = {}
    for (const key of AUTO_ASSIGNMENT_CONFIG_KEYS) out[key] = row[key]
    return out as unknown as AutoAssignmentConfigValues
  }

  /** Luôn có dòng cấu hình: chưa có thì tạo bằng giá trị mặc định */
  private load() {
    return this.prisma.autoAssignmentConfig.upsert({
      where: { id: AUTO_ASSIGNMENT_CONFIG_ID },
      create: { id: AUTO_ASSIGNMENT_CONFIG_ID, ...DEFAULT_AUTO_ASSIGNMENT_CONFIG },
      update: {},
    })
  }

  /** Giá trị cấu hình hiện hành (dùng nội bộ cho các service phân công) */
  async get(): Promise<AutoAssignmentConfigValues> {
    return this.pick(await this.load())
  }

  /** Ảnh chụp cấu hình để lưu vào dự án lúc bấm xác nhận sản xuất / đặt lịch đo (không hồi tố) */
  async getSnapshot() {
    return { ...(await this.get()), snapshotAt: new Date().toISOString() }
  }

  async view() {
    const row = await this.load()
    return {
      config: this.pick(row),
      defaults: DEFAULT_AUTO_ASSIGNMENT_CONFIG,
      updatedAt: row.updatedAt,
      updatedById: row.updatedById,
    }
  }

  /** Gộp thay đổi vào cấu hình hiện tại. Hai tỷ lệ % luôn bù nhau cho đủ 100 */
  private merge(current: AutoAssignmentConfigValues, dto: UpdateAutoAssignmentConfigDto): AutoAssignmentConfigValues {
    const merged: AutoAssignmentConfigValues = { ...current }
    for (const key of AUTO_ASSIGNMENT_CONFIG_KEYS) {
      const value = dto[key]
      if (value !== undefined) (merged as unknown as Record<string, unknown>)[key] = value
    }

    const { manufacturingPercent: m, installationPercent: i } = dto
    if (m !== undefined && i !== undefined) {
      if (m + i !== 100) {
        throw new BadRequestException('Tổng tỷ lệ Sản xuất và Thi công phải bằng 100%.')
      }
    } else if (m !== undefined) {
      merged.installationPercent = 100 - m
    } else if (i !== undefined) {
      merged.manufacturingPercent = 100 - i
    }
    return merged
  }

  private assertValid(c: AutoAssignmentConfigValues) {
    const errors: string[] = []
    if (c.manufacturingPercent + c.installationPercent !== 100) {
      errors.push('Tổng tỷ lệ Sản xuất và Thi công phải bằng 100%.')
    }
    if (c.smallOrderMaxDoors >= c.mediumOrderMaxDoors) {
      errors.push('Ngưỡng đơn nhỏ phải nhỏ hơn ngưỡng đơn vừa.')
    }
    if (!(c.smallOrderMinHours <= c.mediumOrderMinHours && c.mediumOrderMinHours <= c.largeOrderMinHours)) {
      errors.push('Số giờ tối thiểu phải tăng dần: đơn nhỏ <= đơn vừa <= đơn lớn.')
    }
    const shiftMinutes = hhmmToMinutes(c.workDayEnd) - hhmmToMinutes(c.workDayStart)
    if (shiftMinutes <= 0) {
      errors.push('Giờ bắt đầu ca phải sớm hơn giờ kết thúc ca.')
    } else if (c.shiftEndWarningMinutes >= shiftMinutes) {
      errors.push('Ngưỡng cảnh báo trước hết ca phải nhỏ hơn độ dài một ca làm việc.')
    }
    if (errors.length > 0) throw new BadRequestException(errors)
  }

  private errorMessages(error: unknown): string[] {
    if (error instanceof BadRequestException) {
      const res = error.getResponse()
      if (typeof res === 'string') return [res]
      if (res && typeof res === 'object' && 'message' in res) {
        const m = (res as { message: unknown }).message
        if (Array.isArray(m)) return m.filter((x): x is string => typeof x === 'string')
        if (typeof m === 'string') return [m]
      }
    }
    return [error instanceof Error ? error.message : 'Cấu hình không hợp lệ']
  }

  private diff(current: AutoAssignmentConfigValues, merged: AutoAssignmentConfigValues) {
    return AUTO_ASSIGNMENT_CONFIG_KEYS.filter((k) => current[k] !== merged[k]).map((k) => ({
      field: k,
      before: current[k],
      after: merged[k],
    }))
  }

  /**
   * [PREVIEW] Xem trước tác động của cấu hình mới, KHÔNG ghi DB.
   *  - errors: lỗi chặn cứng (nếu có thì valid = false)
   *  - warnings: cảnh báo mềm về chính bộ cấu hình + thời điểm hiện tại so với ca mới
   *  - impact: các lịch hẹn đo / thi công trong tương lai không còn nằm gọn trong giờ hành chính theo cấu hình mới
   */
  async preview(dto: UpdateAutoAssignmentConfigDto) {
    const current = await this.get()
    let merged: AutoAssignmentConfigValues
    try {
      merged = this.merge(current, dto)
      this.assertValid(merged)
    } catch (error) {
      return {
        valid: false as const,
        errors: this.errorMessages(error),
        changes: [],
        hoursChanged: false,
        warnings: [] as string[],
        impact: null,
      }
    }

    const changes = this.diff(current, merged)
    const hoursChanged = changes.some((c) => HOURS_KEYS.includes(c.field))
    const warnings = buildConfigWarnings(merged)
    const now = new Date()

    // Thời điểm hiện tại so với ca / ngưỡng cuối ca mới
    if (hoursChanged) {
      const shift = getShiftState(now, merged)
      if (!shift.insideShift) {
        warnings.push(
          `Theo cấu hình mới, bây giờ đang ngoài giờ hành chính (${merged.workDayStart} - ${merged.workDayEnd}): chốt sản xuất lúc này thì việc xưởng chỉ bắt đầu từ ca kế tiếp.`,
        )
      } else if (shift.nearShiftEnd) {
        warnings.push(
          `Theo cấu hình mới, bây giờ còn ${shift.remainingMinutes} phút tới hết ca (${merged.workDayEnd}), nằm trong ngưỡng cảnh báo ${merged.shiftEndWarningMinutes} phút: chốt sản xuất lúc này sẽ bị cảnh báo "sắp hết ca".`,
        )
      }
    }

    const [surveyProjects, installProjects, unstartedWorkshopTasks, manufacturingProjects] = await Promise.all([
      this.prisma.project.findMany({
        where: {
          status: { in: [ProjectStatus.PENDING, ProjectStatus.SURVEYING] },
          surveyScheduledAt: { gte: now },
        },
        select: { code: true, surveyScheduledAt: true },
        orderBy: { surveyScheduledAt: 'asc' },
      }),
      this.prisma.project.findMany({
        where: {
          status: { in: [ProjectStatus.MANUFACTURING, ProjectStatus.READY_TO_SHIP, ProjectStatus.INSTALLING] },
          hasFixedInstallTime: true,
          installScheduledAt: { gte: now },
        },
        select: { code: true, installScheduledAt: true },
        orderBy: { installScheduledAt: 'asc' },
      }),
      this.prisma.task.count({
        where: {
          taskType: { in: [TaskType.FRAME_ASSEMBLY, TaskType.CUT_ALUMINUM] },
          status: TaskStatus.TODO,
          startedAt: null,
          project: { status: ProjectStatus.MANUFACTURING },
        },
      }),
      this.prisma.project.count({ where: { status: ProjectStatus.MANUFACTURING } }),
    ])

    const surveySlotsNotFitting: {
      projectCode: string
      at: Date
      atText: string
      newlyBroken: boolean
      reason: string | null
    }[] = []
    for (const p of surveyProjects) {
      if (!p.surveyScheduledAt) continue
      const next = checkSlotFitsWorkDay(p.surveyScheduledAt, merged.surveySlotLockMinutes, merged, 'Ca đo')
      if (next.fits) continue
      const before = checkSlotFitsWorkDay(p.surveyScheduledAt, current.surveySlotLockMinutes, current, 'Ca đo')
      surveySlotsNotFitting.push({
        projectCode: p.code,
        at: p.surveyScheduledAt,
        atText: fmtVn(p.surveyScheduledAt),
        newlyBroken: before.fits,
        reason: next.warning,
      })
    }

    const installSlotsNotFitting: typeof surveySlotsNotFitting = []
    for (const p of installProjects) {
      if (!p.installScheduledAt) continue
      const next = checkSlotFitsWorkDay(p.installScheduledAt, merged.installSlotLockMinutes, merged, 'Ca thi công')
      if (next.fits) continue
      const before = checkSlotFitsWorkDay(p.installScheduledAt, current.installSlotLockMinutes, current, 'Ca thi công')
      installSlotsNotFitting.push({
        projectCode: p.code,
        at: p.installScheduledAt,
        atText: fmtVn(p.installScheduledAt),
        newlyBroken: before.fits,
        reason: next.warning,
      })
    }

    const newlySurvey = surveySlotsNotFitting.filter((s) => s.newlyBroken).length
    const newlyInstall = installSlotsNotFitting.filter((s) => s.newlyBroken).length
    if (newlySurvey > 0) {
      warnings.push(`${newlySurvey} lịch hẹn đo sắp tới sẽ không còn nằm gọn trong giờ hành chính theo cấu hình mới.`)
    }
    if (newlyInstall > 0) {
      warnings.push(
        `${newlyInstall} lịch hẹn thi công sắp tới sẽ không còn nằm gọn trong giờ hành chính theo cấu hình mới.`,
      )
    }
    if (hoursChanged && unstartedWorkshopTasks > 0) {
      warnings.push(
        `Đổi giờ làm: ${unstartedWorkshopTasks} việc xưởng chưa bắt đầu của ${manufacturingProjects} dự án đang sản xuất sẽ được dời / xếp lại.`,
      )
    }

    return {
      valid: true as const,
      errors: [] as string[],
      changes,
      hoursChanged,
      warnings,
      impact: {
        surveySlotsNotFitting,
        installSlotsNotFitting,
        manufacturingProjects,
        unstartedWorkshopTasks,
        willReplanProduction: hoursChanged,
      },
      config: merged,
    }
  }

  /**
   * Đổi giờ hành chính: (1) dời việc xưởng chưa bắt đầu đang hẹn sang ca sau lên khung giờ mới,
   * (2) giao bù cho dự án còn thiếu thợ. Lỗi không làm hỏng việc lưu cấu hình.
   */
  private async reopenProduction() {
    try {
      // import động: tránh vòng import file với productionassignment.service
      const { ProductionAssignmentService } = await import('../productionAssignment/productionassignment.service')
      const production = this.moduleRef.get(ProductionAssignmentService, { strict: false })
      const released = await production.replanUnstarted()
      const result = await production.topUpAll()
      return { triggered: true as const, released, ...result }
    } catch (error) {
      this.logger.error(
        'Không chạy lại được phân công sản xuất sau khi đổi cấu hình',
        error instanceof Error ? error.stack : '',
      )
      return { triggered: false as const, error: error instanceof Error ? error.message : 'Lỗi không xác định' }
    }
  }

  async update(dto: UpdateAutoAssignmentConfigDto, userId: string) {
    const current = await this.get()
    const merged = this.merge(current, dto)
    this.assertValid(merged)

    const changes = this.diff(current, merged)
    if (changes.length === 0) {
      throw new BadRequestException('Không có thông số nào thay đổi so với cấu hình hiện tại.')
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.autoAssignmentConfig.update({
        where: { id: AUTO_ASSIGNMENT_CONFIG_ID },
        data: { ...merged, updatedById: userId },
      })
      await tx.auditLog.create({
        data: {
          userId,
          action: 'UPDATE_AUTO_ASSIGNMENT_CONFIG',
          targetEntity: 'AutoAssignmentConfig',
          targetId: AUTO_ASSIGNMENT_CONFIG_ID,
          metaData: { changes },
        },
      })
    })

    const hoursChanged = changes.some((c) => HOURS_KEYS.includes(c.field))
    const reopen = hoursChanged ? await this.reopenProduction() : null

    return {
      message:
        'Đã lưu cấu hình. Áp dụng cho đơn mới đặt lịch đo hoặc mới xác nhận sản xuất. ' +
        'Thời gian khóa ca đo mới cũng được áp dụng ngay khi kiểm tra trùng lịch, kể cả với các ca đo tự động chưa bắt đầu; ' +
        'ca đã bắt đầu và ca giao tay có thời hạn riêng giữ nguyên.' +
        (hoursChanged
          ? ' Giờ hành chính thay đổi nên hệ thống đã dời việc chưa bắt đầu và chạy lại phân công cho các dự án sản xuất còn thiếu thợ.'
          : ''),
      warnings: buildConfigWarnings(merged),
      reopenProduction: reopen,
      ...(await this.view()),
    }
  }

  /** Nút "Khôi phục mặc định": đưa toàn bộ thông số về chuẩn ban đầu chỉ với 1 lần bấm */
  async reset(userId: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.autoAssignmentConfig.upsert({
        where: { id: AUTO_ASSIGNMENT_CONFIG_ID },
        create: { id: AUTO_ASSIGNMENT_CONFIG_ID, ...DEFAULT_AUTO_ASSIGNMENT_CONFIG, updatedById: userId },
        update: { ...DEFAULT_AUTO_ASSIGNMENT_CONFIG, updatedById: userId },
      })
      await tx.auditLog.create({
        data: {
          userId,
          action: 'RESET_AUTO_ASSIGNMENT_CONFIG',
          targetEntity: 'AutoAssignmentConfig',
          targetId: AUTO_ASSIGNMENT_CONFIG_ID,
          metaData: { restoredTo: { ...DEFAULT_AUTO_ASSIGNMENT_CONFIG } },
        },
      })
    })
    const reopen = await this.reopenProduction()
    return { message: 'Đã khôi phục cấu hình mặc định.', reopenProduction: reopen, ...(await this.view()) }
  }
}
