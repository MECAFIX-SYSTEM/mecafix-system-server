/**
 * production-assignment.planner.ts - HÀM THUẦN (không đụng DB) cho luồng phân công tự động khi đi sản xuất.
 *
 * Không chia chặng. Thợ cắt và thợ lắp khung cùng nhận khung [giờ bắt đầu, hạn chót] (getAssignWindow).
 * Lắp khung: mọi bộ cửa nhận NGUYÊN khung đó (planFrameAssignmentsFlat), không chia lát giờ.
 * Tỷ lệ 60/40 trong cấu hình chỉ dùng để ước tính hạn chót xưởng và cảnh báo, không dùng để chia việc.
 */

import { TaskStatus } from '@prisma/client'
import { startOfVnDay } from '../door-assignments/door-task.constants'

const MINUTE_MS = 60_000
const DAY_MS = 86_400_000

export interface BusySlot {
  start: Date
  end: Date
}

export interface WorkerCandidate {
  id: string
  fullName: string
  /** Điểm độ bận: mỗi việc đang mở = 1, việc gặp khách (đo / thi công) = 2 */
  load: number
  busy: BusySlot[]
}

export interface FrameSlot {
  doorId: string
  doorCode: string
  start: Date
  end: Date
  minutes: number
}

export interface FrameAssignment extends FrameSlot {
  workerId: string
  workerName: string
}

export interface FramePlanResult {
  mode: 'SINGLE' | 'SPLIT'
  assignments: FrameAssignment[]
  unassigned: FrameSlot[]
}

/** Hai khoảng chồng nhau? (chạm biên không tính) */
export const overlaps = (aStart: Date, aEnd: Date, bStart: Date, bEnd: Date) =>
  aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime()

export const isFree = (w: WorkerCandidate, start: Date, end: Date) =>
  !w.busy.some((b) => overlaps(start, end, b.start, b.end))

/** Thợ rảnh trong khung giờ, ít việc nhất. Bằng điểm thì xếp theo tên cho kết quả ổn định. */
export function pickLeastBusy(candidates: WorkerCandidate[], start: Date, end: Date): WorkerCandidate | undefined {
  return candidates
    .filter((c) => isFree(c, start, end))
    .sort((a, b) => a.load - b.load || a.fullName.localeCompare(b.fullName) || a.id.localeCompare(b.id))[0]
}

/** Chia đều khung giờ cho từng bộ cửa, nối tiếp nhau. null nếu quỹ giờ ít hơn 1 phút / bộ. */
export function buildFrameSlots(
  frameStart: Date,
  frameEnd: Date,
  doors: { id: string; code: string }[],
): FrameSlot[] | null {
  if (doors.length === 0) return []
  const totalMinutes = Math.floor((frameEnd.getTime() - frameStart.getTime()) / MINUTE_MS)
  const slotMinutes = Math.floor(totalMinutes / doors.length)
  if (slotMinutes < 1) return null
  return doors.map((d, i) => {
    const start = new Date(frameStart.getTime() + i * slotMinutes * MINUTE_MS)
    return {
      doorId: d.id,
      doorCode: d.code,
      start,
      end: new Date(start.getTime() + slotMinutes * MINUTE_MS),
      minutes: slotMinutes,
    }
  })
}

/**
 * (Cũ, còn dùng trong spec) Giao các bộ cửa cho thợ lắp khung theo từng lát giờ.
 *  - SINGLE: có 1 thợ rảnh ở MỌI khung giờ -> giao hết cho thợ ít việc nhất.
 *  - SPLIT : không ai rảnh trọn khung -> mỗi bộ giao cho thợ rảnh, ít việc nhất ở khung giờ của bộ đó.
 *  - Bộ nào không ai rảnh được trả về unassigned để chủ xưởng xử lý tay.
 */
export function planFrameAssignments(candidates: WorkerCandidate[], slots: FrameSlot[]): FramePlanResult {
  const full = candidates
    .filter((c) => slots.every((s) => isFree(c, s.start, s.end)))
    .sort((a, b) => a.load - b.load || a.fullName.localeCompare(b.fullName) || a.id.localeCompare(b.id))[0]
  if (full) {
    return {
      mode: 'SINGLE',
      assignments: slots.map((s) => ({ ...s, workerId: full.id, workerName: full.fullName })),
      unassigned: [],
    }
  }

  const pool = candidates.map((c) => ({ ...c, busy: [...c.busy] }))
  const assignments: FrameAssignment[] = []
  const unassigned: FrameSlot[] = []
  for (const s of slots) {
    const w = pickLeastBusy(pool, s.start, s.end)
    if (!w) {
      unassigned.push(s)
      continue
    }
    w.busy.push({ start: s.start, end: s.end })
    w.load += 1
    assignments.push({ ...s, workerId: w.id, workerName: w.fullName })
  }
  return { mode: 'SPLIT', assignments, unassigned }
}

/**
 * [MỚI] Lắp khung là việc xưởng: MỌI bộ cửa nhận NGUYÊN khung [start, end], không chia lát giờ.
 *  - Thợ "rảnh" = không có việc chặn (do caller đưa vào busy) chồng lên khung giờ.
 *  - Mỗi bộ giao cho thợ rảnh đang có ít việc nhất (tính cả các bộ vừa giao trong lần chạy này).
 *  - Không ai rảnh -> toàn bộ vào unassigned.
 */
export function planFrameAssignmentsFlat(
  candidates: WorkerCandidate[],
  doors: { id: string; code: string }[],
  start: Date,
  end: Date,
): FramePlanResult {
  const minutes = Math.floor((end.getTime() - start.getTime()) / MINUTE_MS)
  const slotOf = (d: { id: string; code: string }): FrameSlot => ({
    doorId: d.id,
    doorCode: d.code,
    start,
    end,
    minutes,
  })
  if (doors.length === 0) return { mode: 'SINGLE', assignments: [], unassigned: [] }
  if (minutes < 1) return { mode: 'SINGLE', assignments: [], unassigned: doors.map(slotOf) }

  const pool = candidates.filter((c) => isFree(c, start, end)).map((c) => ({ ...c }))
  if (pool.length === 0) return { mode: 'SINGLE', assignments: [], unassigned: doors.map(slotOf) }

  const byLoad = (a: WorkerCandidate, b: WorkerCandidate) =>
    a.load - b.load || a.fullName.localeCompare(b.fullName) || a.id.localeCompare(b.id)

  const assignments: FrameAssignment[] = []
  for (const d of doors) {
    pool.sort(byLoad)
    const w = pool[0]
    w.load += 1
    assignments.push({ ...slotOf(d), workerId: w.id, workerName: w.fullName })
  }
  const workerCount = new Set(assignments.map((a) => a.workerId)).size
  return { mode: workerCount > 1 ? 'SPLIT' : 'SINGLE', assignments, unassigned: [] }
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

/**
 * Khung giờ giao việc: [bắt đầu, hạn chót].
 *  - Đang trong ca: bắt đầu ngay.
 *  - Trước ca: giờ vào ca hôm nay. Sau ca: giờ vào ca ngày mai.
 *  - Nếu ca kế tiếp quá sát hạn chót thì bắt đầu ngay.
 * null nếu hạn chót còn dưới 2 phút.
 */
export function getAssignWindow(
  now: Date,
  deadline: Date,
  workDayStart: string,
  workDayEnd: string,
): { start: Date; end: Date } | null {
  const dayStart = startOfVnDay(now).getTime()
  const shiftStart = dayStart + toMinutes(workDayStart) * MINUTE_MS
  const shiftEnd = dayStart + toMinutes(workDayEnd) * MINUTE_MS
  let start = now.getTime()
  if (start < shiftStart) start = shiftStart
  else if (start >= shiftEnd) start = shiftStart + DAY_MS
  if (deadline.getTime() - start < 2 * MINUTE_MS) start = now.getTime()
  if (deadline.getTime() - start < 2 * MINUTE_MS) return null
  return { start: new Date(start), end: deadline }
}

/**
 * Việc CHƯA BẮT ĐẦU của các ngày trước (hết ca mà thợ chưa làm): coi như chưa giao,
 * ngày làm việc mới xếp lại cho thợ rảnh. Việc đã bắt đầu / đang làm lại thì giữ nguyên với thợ đó.
 */
export const isStaleUnstartedTask = (
  t: { status: TaskStatus; startedAt: Date | null; dueAt: Date | null },
  now: Date,
) =>
  t.status === TaskStatus.TODO &&
  t.startedAt === null &&
  t.dueAt !== null &&
  t.dueAt.getTime() < startOfVnDay(now).getTime()
