import { BadRequestException } from '@nestjs/common'
import { AssignKind } from './door-task.constants'

/**
 * 4 mốc thời gian của dự án:
 *   createdAt (ngày tạo) <= surveyScheduledAt (ngày hẹn đo) < installScheduledAt (ngày hẹn thi công)
 *   < expectedDeliveryAt (ngày bàn giao)
 */
export interface ProjectSchedule {
  createdAt: Date
  surveyScheduledAt: Date | null
  installScheduledAt: Date | null
  expectedDeliveryAt: Date | null
}

export interface KindWindow {
  /** Giờ bắt đầu sớm nhất được phép (null = chỉ cần không ở quá khứ) */
  earliest: Date | null
  /** Giờ kết thúc muộn nhất được phép */
  latest: Date | null
  /** Các mốc dự án còn thiếu để xếp lịch giai đoạn này */
  missing: string[]
}

export const fmtVn = (d: Date) => d.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false })

/** Kiểm tra thứ tự các mốc. Mốc nào chưa có thì bỏ qua. */
export function assertScheduleChain(s: ProjectSchedule) {
  const points = [
    { key: 'createdAt', label: 'ngày tạo dự án', at: s.createdAt },
    { key: 'surveyScheduledAt', label: 'ngày hẹn đo', at: s.surveyScheduledAt },
    { key: 'installScheduledAt', label: 'ngày hẹn thi công', at: s.installScheduledAt },
    { key: 'expectedDeliveryAt', label: 'ngày bàn giao', at: s.expectedDeliveryAt },
  ].filter((p): p is { key: string; label: string; at: Date } => p.at !== null)

  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1]
    const cur = points[i]
    const wrong = prev.key === 'createdAt' ? cur.at < prev.at : cur.at <= prev.at
    if (wrong) {
      throw new BadRequestException(
        `${cur.label} (${fmtVn(cur.at)}) phải ${prev.key === 'createdAt' ? 'không sớm hơn' : 'sau'} ${prev.label} (${fmtVn(prev.at)}).`,
      )
    }
  }
}

/**
 * Khung giờ cho phép của từng giai đoạn:
 *   FRAME    (lắp khung)  : bây giờ  -> ngày hẹn thi công   (khung phải xong trước khi ra công trình)
 *   SITE     (thi công)   : ngày hẹn thi công -> ngày bàn giao
 *   CLEANING (vệ sinh)    : ngày hẹn thi công -> ngày bàn giao (và sau khi bộ đó thi công xong, kiểm ở service)
 */
export function getKindWindow(kind: AssignKind, s: ProjectSchedule): KindWindow {
  const missing: string[] = []
  if (kind === 'FRAME') {
    if (!s.installScheduledAt) missing.push('installScheduledAt (ngày hẹn thi công)')
    return { earliest: null, latest: s.installScheduledAt, missing }
  }
  if (!s.installScheduledAt) missing.push('installScheduledAt (ngày hẹn thi công)')
  if (!s.expectedDeliveryAt) missing.push('expectedDeliveryAt (ngày bàn giao)')
  return { earliest: s.installScheduledAt, latest: s.expectedDeliveryAt, missing }
}

/** Hai khoảng [aStart, aEnd) và [bStart, bEnd) có chồng nhau không (chạm biên không tính là trùng) */
export const rangesOverlap = (aStart: Date, aEnd: Date, bStart: Date, bEnd: Date) =>
  aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime()

/** Giờ bắt đầu của task: task cũ (chưa có plannedStartAt) dùng assignedAt */
export const taskStart = (t: { plannedStartAt: Date | null; assignedAt: Date }) => t.plannedStartAt ?? t.assignedAt
