import { BadRequestException, Injectable } from '@nestjs/common'
import { PrismaService } from '../../database/prisma.service'
import {
  AUTO_ASSIGNMENT_CONFIG_ID,
  AUTO_ASSIGNMENT_CONFIG_KEYS,
  AutoAssignmentConfigValues,
  DEFAULT_AUTO_ASSIGNMENT_CONFIG,
} from './auto-assignment-config.defaults'
import { UpdateAutoAssignmentConfigDto } from './dto/update-auto-assignment-config.dto'

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

@Injectable()
export class AutoAssignmentConfigService {
  constructor(private readonly prisma: PrismaService) {}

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
    if (toMinutes(c.workDayStart) >= toMinutes(c.workDayEnd)) {
      errors.push('Giờ bắt đầu ca phải sớm hơn giờ kết thúc ca.')
    }
    if (errors.length > 0) throw new BadRequestException(errors)
  }

  async update(dto: UpdateAutoAssignmentConfigDto, userId: string) {
    const current = await this.get()
    const merged = this.merge(current, dto)
    this.assertValid(merged)

    const changes = AUTO_ASSIGNMENT_CONFIG_KEYS.filter((k) => current[k] !== merged[k]).map((k) => ({
      field: k,
      before: current[k],
      after: merged[k],
    }))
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

    return {
      message:
        'Đã lưu cấu hình. Áp dụng cho đơn mới đặt lịch đo hoặc mới xác nhận sản xuất. ' +
        'Thời gian khóa ca đo mới cũng được áp dụng ngay khi kiểm tra trùng lịch, kể cả với các ca đo tự động chưa bắt đầu; ' +
        'ca đã bắt đầu và ca giao tay có thời hạn riêng giữ nguyên.',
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
    return { message: 'Đã khôi phục cấu hình mặc định.', ...(await this.view()) }
  }
}
