/**
 * working-time.util.ts - TÍNH GIỜ LÀM VIỆC (giờ VN, chỉ trong khung workDayStart - workDayEnd)
 * Hàm thuần, chưa xử lý nghỉ trưa / Chủ nhật / lễ / OT (phase 2).
 */
import { Prisma } from '@prisma/client'
import { startOfVnDay } from '../door-assignments/door-task.constants'
import {
  AUTO_ASSIGNMENT_CONFIG_ID,
  DEFAULT_AUTO_ASSIGNMENT_CONFIG,
} from '../system-config/auto-assignment-config.defaults'

const MINUTE_MS = 60_000
const DAY_MS = 86_400_000
const MAX_DAYS_SCAN = 366 * 5

export interface WorkHours {
  /** HH:mm (giờ VN) */
  workDayStart: string
  /** HH:mm (giờ VN) */
  workDayEnd: string
}

export const hhmmToMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

/** Khung giờ làm [start, end] (ms) của ngày VN chứa thời điểm t */
function dayWindow(t: Date, wh: WorkHours) {
  const d0 = startOfVnDay(t).getTime()
  return { start: d0 + hhmmToMinutes(wh.workDayStart) * MINUTE_MS, end: d0 + hhmmToMinutes(wh.workDayEnd) * MINUTE_MS }
}

/** Trước ca -> giờ vào ca hôm nay. Trong ca -> giữ nguyên. Đúng / sau giờ hết ca -> giờ vào ca ngày mai. */
export function snapToWork(t: Date, wh: WorkHours): Date {
  const { start, end } = dayWindow(t, wh)
  const ms = t.getTime()
  if (ms < start) return new Date(start)
  if (ms >= end) return new Date(start + DAY_MS)
  return t
}

/** 00 giờ làm việc đầu tiên của NGÀY MAI (giờ VN) tính từ `now` */
export function nextWorkdayStart(now: Date, wh: WorkHours): Date {
  return new Date(startOfVnDay(now).getTime() + DAY_MS + hhmmToMinutes(wh.workDayStart) * MINUTE_MS)
}

/**
 * Cộng `minutes` phút LÀM VIỆC vào `from`. Bắt đầu từ snapToWork(from).
 * Hết đúng giờ hết ca thì kết thúc ở workDayEnd (không nhảy sang sáng mai).
 */
export function addWorkingMinutes(from: Date, minutes: number, wh: WorkHours): Date {
  let cur = snapToWork(from, wh).getTime()
  let remaining = Math.max(0, minutes) * MINUTE_MS
  if (remaining === 0) return new Date(cur)
  for (let i = 0; i < MAX_DAYS_SCAN; i++) {
    const { end } = dayWindow(new Date(cur), wh)
    const room = end - cur
    if (remaining <= room) return new Date(cur + remaining)
    remaining -= room
    cur = dayWindow(new Date(cur + DAY_MS), wh).start
  }
  return new Date(cur)
}

/** Số GIÂY làm việc nằm trong [a, b]. b <= a trả 0. */
export function workingSecondsBetween(a: Date, b: Date, wh: WorkHours): number {
  if (b.getTime() <= a.getTime()) return 0
  let total = 0
  let day = startOfVnDay(a).getTime()
  const from = a.getTime()
  const to = b.getTime()
  for (let i = 0; i < MAX_DAYS_SCAN && day <= to; i++) {
    const w = dayWindow(new Date(day), wh)
    const s = Math.max(w.start, from)
    const e = Math.min(w.end, to)
    if (e > s) total += e - s
    day += DAY_MS
  }
  return Math.floor(total / 1000)
}

/** Số PHÚT làm việc (làm tròn) nằm trong [a, b] */
export const workingMinutesBetween = (a: Date, b: Date, wh: WorkHours) =>
  Math.round(workingSecondsBetween(a, b, wh) / 60)

/** Đọc khung giờ làm từ DB (dùng được cả với tx). Chưa có dòng config thì dùng mặc định. */
export async function loadWorkHours(db: Pick<Prisma.TransactionClient, 'autoAssignmentConfig'>): Promise<WorkHours> {
  const row = await db.autoAssignmentConfig.findUnique({
    where: { id: AUTO_ASSIGNMENT_CONFIG_ID },
    select: { workDayStart: true, workDayEnd: true },
  })
  return {
    workDayStart: row?.workDayStart ?? DEFAULT_AUTO_ASSIGNMENT_CONFIG.workDayStart,
    workDayEnd: row?.workDayEnd ?? DEFAULT_AUTO_ASSIGNMENT_CONFIG.workDayEnd,
  }
}
