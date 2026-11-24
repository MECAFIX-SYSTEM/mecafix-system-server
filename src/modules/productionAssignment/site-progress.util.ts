import { TaskStatus } from '@prisma/client'

export type SiteProgressLevel = 'NORMAL' | 'YELLOW' | 'RED'

export interface SiteProgress {
  level: SiteProgressLevel
  remainingDoors: number
  perDoorHours: number
  remainingHours: number
  requiredHours: number
}

const HOUR_MS = 3_600_000
const round2 = (n: number) => Math.round(n * 100) / 100

export const DEFAULT_NEAR_PERCENT = 25

/** Lấy nearDeadlinePercent từ snapshot cấu hình lưu trên dự án */
export function readNearPercent(snapshot: unknown, fallback = DEFAULT_NEAR_PERCENT): number {
  if (typeof snapshot === 'object' && snapshot !== null && !Array.isArray(snapshot)) {
    const v = (snapshot as Record<string, unknown>).nearDeadlinePercent
    if (typeof v === 'number' && v > 0 && v < 100) return v
  }
  return fallback
}

/**
 * Thời gian chuẩn 1 bộ = (bàn giao - giờ thi công) / tổng số bộ.
 * Chỉ đánh giá từ lúc tới giờ thi công.
 *  - ĐỎ  : hết giờ bàn giao, hoặc quỹ giờ còn lại < thời gian cần làm nốt số bộ chưa xong.
 *  - VÀNG: quỹ giờ còn lại < nearPercent% tổng quỹ, hoặc dư ra so với thời gian cần < nearPercent% thời gian cần.
 */
export function computeSiteProgress(input: {
  now: Date
  installAt: Date | null
  handoverAt: Date | null
  totalDoors: number
  doneDoors: number
  nearPercent: number
}): SiteProgress {
  const { now, installAt, handoverAt, totalDoors, doneDoors, nearPercent } = input
  const remainingDoors = Math.max(0, totalDoors - doneDoors)
  const normal: SiteProgress = {
    level: 'NORMAL',
    remainingDoors,
    perDoorHours: 0,
    remainingHours: 0,
    requiredHours: 0,
  }
  if (!installAt || !handoverAt || totalDoors <= 0 || remainingDoors === 0) return normal

  const windowMs = handoverAt.getTime() - installAt.getTime()
  if (windowMs <= 0) return normal
  const perDoorMs = windowMs / totalDoors
  const requiredMs = remainingDoors * perDoorMs
  const remainingMs = handoverAt.getTime() - now.getTime()
  const base = {
    remainingDoors,
    perDoorHours: round2(perDoorMs / HOUR_MS),
    remainingHours: round2(Math.max(0, remainingMs) / HOUR_MS),
    requiredHours: round2(requiredMs / HOUR_MS),
  }
  if (now.getTime() < installAt.getTime()) return { ...normal, ...base }

  if (remainingMs <= 0 || remainingMs < requiredMs) return { ...base, level: 'RED' }
  const ratio = nearPercent / 100
  if (remainingMs < windowMs * ratio || remainingMs - requiredMs < requiredMs * ratio) {
    return { ...base, level: 'YELLOW' }
  }
  return { ...base, level: 'NORMAL' }
}

/**
 * 0 = Khẩn cấp / đang làm dở, 1 = Đơn gấp, 2 = Sắp tới hạn,
 * 3 = còn lại (xếp theo giờ hẹn gần nhất), 4 = đã xong (xuống cuối)
 */
export function sitePriorityRank(t: { status: TaskStatus; isUrgent: boolean; progressLevel: SiteProgressLevel }) {
  if (t.status === TaskStatus.DONE) return 4
  if (t.progressLevel === 'RED' || t.status === TaskStatus.IN_PROGRESS || t.status === TaskStatus.REWORK) return 0
  if (t.isUrgent) return 1
  if (t.progressLevel === 'YELLOW') return 2
  return 3
}

export function compareSiteTasks(
  a: { rank: number; plannedStartAt: Date | null; dueAt: Date | null },
  b: { rank: number; plannedStartAt: Date | null; dueAt: Date | null },
) {
  const at = (x: typeof a) => (x.plannedStartAt ?? x.dueAt)?.getTime() ?? Number.MAX_SAFE_INTEGER
  return a.rank - b.rank || at(a) - at(b)
}
