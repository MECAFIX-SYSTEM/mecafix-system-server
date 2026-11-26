/**
- production-assignment.planner.ts - HÀM THUẦN (không đụng DB) cho luồng phân công tự động khi đi sản xuất.
 *
- Không chia chặng. Thợ cắt và thợ lắp khung cùng nhận khung [giờ bắt đầu, hạn chót] (getAssignWindow).
- Lắp khung: mọi bộ cửa nhận NGUYÊN khung đó (planFrameAssignmentsFlat), không chia lát giờ.
- Tỷ lệ 60/40 trong cấu hình chỉ dùng để ước tính hạn chót xưởng và cảnh báo, không dùng để chia việc.
 */

import { TaskStatus } from '@prisma/client'
import { startOfVnDay } from '../door-assignments/door-task.constants'
import { AutoAssignmentConfigValues } from '../system-config/auto-assignment-config.defaults'
import { getScaleRule } from '../system-config/auto-assignment.calculator'
import { WorkHours, addWorkingMinutes, snapToWork } from './working-time.util'

const MINUTE_MS = 60_000
const DAY_MS = 86_400_000

export interface BusySlot {
  start: Date
  end: Date
}

export interface WorkerCandidate {
  id: string
  fullName: string
  /** Số việc đang mở có khung giờ giao với ngày đang xét (mỗi việc = 1) */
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
- (Cũ, còn dùng trong spec) Giao các bộ cửa cho thợ lắp khung theo từng lát giờ.
-  - SINGLE: có 1 thợ rảnh ở MỌI khung giờ -> giao hết cho thợ ít việc nhất.
-  - SPLIT : không ai rảnh trọn khung -> mỗi bộ giao cho thợ rảnh, ít việc nhất ở khung giờ của bộ đó.
-  - Bộ nào không ai rảnh được trả về unassigned để chủ xưởng xử lý tay.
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
- [MỚI] Lắp khung là việc xưởng: MỌI bộ cửa nhận NGUYÊN khung [start, end], không chia lát giờ.
-  - Thợ "rảnh" = không có việc chặn (do caller đưa vào busy) chồng lên khung giờ.
-  - Mỗi bộ giao cho thợ rảnh đang có ít việc nhất (tính cả các bộ vừa giao trong lần chạy này).
-  - Không ai rảnh -> toàn bộ vào unassigned.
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
- Khung giờ giao việc: [bắt đầu, hạn chót].
-  - Đang trong ca: bắt đầu ngay.
-  - Trước ca: giờ vào ca hôm nay. Sau ca: giờ vào ca ngày mai.
-  - Nếu ca kế tiếp quá sát hạn chót thì bắt đầu ngay.
- null nếu hạn chót còn dưới 2 phút.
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
- Việc CHƯA BẮT ĐẦU của các ngày trước (hết ca mà thợ chưa làm): coi như chưa giao,
- ngày làm việc mới xếp lại cho thợ rảnh. Việc đã bắt đầu / đang làm lại thì giữ nguyên với thợ đó.
 */
export const isStaleUnstartedTask = (
  t: { status: TaskStatus; startedAt: Date | null; dueAt: Date | null },
  now: Date,
) =>
  t.status === TaskStatus.TODO &&
  t.startedAt === null &&
  t.dueAt !== null &&
  t.dueAt.getTime() < startOfVnDay(now).getTime()

// ---------------------------------------------------------------------------
// [MỚI] Chia quỹ giờ sản xuất theo quy mô đơn và xếp lịch nối tiếp theo GIỜ LÀM
// ---------------------------------------------------------------------------
/** Số giờ tối thiểu theo quy mô đơn (2-4-6 ngày), coi như giờ làm việc */
export const pickOrderMinHours = (doorCount: number, cfg: AutoAssignmentConfigValues) =>
  getScaleRule(doorCount, cfg).minHours

/**
 * Chia quỹ giờ sản xuất THẬT của dự án: ~40% cắt, ~60% lắp khung (chia đều theo bộ cửa).
 *  - availableMinutes: số phút LÀM VIỆC thật từ lúc bắt đầu đến hạn chót. run() luôn truyền vào.
 *  - Không truyền: dùng định mức cấu hình (chỉ để giữ test cũ).
 * Định mức đơn nhỏ/vừa/lớn chỉ dùng cho cờ ĐƠN GẤP, không dùng để chia việc khi có availableMinutes.
 */
export function splitProductionMinutes(doorCount: number, cfg: AutoAssignmentConfigValues, availableMinutes?: number) {
  const minHours = pickOrderMinHours(doorCount, cfg)
  const hasWindow = availableMinutes !== undefined
  const totalMinutes = hasWindow
    ? Math.max(2, Math.floor(availableMinutes))
    : Math.round((minHours * 60 * cfg.manufacturingPercent) / 100)

  const cutMinutes = Math.max(1, Math.round(totalMinutes * 0.4))
  const frameTotalMinutes = Math.max(1, totalMinutes - cutMinutes)
  const doors = Math.max(doorCount, 1)
  // Có khung giờ thật: làm tròn XUỐNG và không giữ sàn 15 phút, để tổng các bộ không vượt hạn chót
  const perDoorMinutes = hasWindow
    ? Math.max(1, Math.floor(frameTotalMinutes / doors))
    : Math.max(Math.round(frameTotalMinutes / doors), 15)
  return { minHours, totalMinutes, cutMinutes, frameTotalMinutes, perDoorMinutes }
}
export interface EarliestJob {
  id: string
  code: string
  /** phút LÀM VIỆC */
  minutes: number
}

export interface EarliestAssignment {
  jobId: string
  jobCode: string
  workerId: string
  workerName: string
  start: Date
  end: Date
  minutes: number
}

export interface EarliestUnassigned {
  jobId: string
  jobCode: string
  minutes: number
  reason: string
  /** Giờ sớm nhất có thợ rảnh (null nếu không có thợ nào) */
  suggestedAt: Date | null
}

export interface EarliestResult {
  assignments: EarliestAssignment[]
  unassigned: EarliestUnassigned[]
}

/** Giờ bắt đầu sớm nhất >= from mà thợ rảnh trọn `minutes` phút làm việc */
function earliestSlot(w: WorkerCandidate, minutes: number, from: Date, wh: WorkHours) {
  let start = snapToWork(from, wh)
  for (let i = 0; i < 200; i++) {
    const end = addWorkingMinutes(start, minutes, wh)
    const blockers = w.busy.filter((b) => overlaps(start, end, b.start, b.end))
    if (blockers.length === 0) return { start, end }
    start = snapToWork(new Date(Math.min(...blockers.map((b) => b.end.getTime()))), wh)
  }
  return { start, end: addWorkingMinutes(start, minutes, wh) }
}

/**
- Mỗi việc giao cho thợ rảnh SỚM NHẤT, nối tiếp theo giờ làm, không chồng giờ.
- end > ceiling thì vào unassigned kèm suggestedAt. Cũng dùng làm findEarliestFree() cho luồng thi công.
 */
export function scheduleEarliest(
  workers: WorkerCandidate[],
  jobs: EarliestJob[],
  from: Date,
  ceiling: Date | null,
  wh: WorkHours,
): EarliestResult {
  const pool = workers.map((w) => ({ ...w, busy: [...w.busy] }))
  const assignments: EarliestAssignment[] = []
  const unassigned: EarliestUnassigned[] = []

  for (const job of jobs) {
    const miss = (reason: string, suggestedAt: Date | null) =>
      unassigned.push({ jobId: job.id, jobCode: job.code, minutes: job.minutes, reason, suggestedAt })

    let best: { w: WorkerCandidate; start: Date; end: Date } | null = null
    for (const w of pool) {
      const s = earliestSlot(w, job.minutes, from, wh)
      const better =
        !best ||
        s.end.getTime() < best.end.getTime() ||
        (s.end.getTime() === best.end.getTime() &&
          (w.load - best.w.load || w.fullName.localeCompare(best.w.fullName) || w.id.localeCompare(best.w.id)) < 0)
      if (better) best = { w, ...s }
    }

    if (!best) {
      miss('Không có thợ nào đang hoạt động.', null)
      continue
    }
    if (ceiling && best.end.getTime() > ceiling.getTime()) {
      miss('Không thợ nào làm xong trước hạn chót.', best.start)
      continue
    }
    best.w.busy.push({ start: best.start, end: best.end })
    best.w.load += 1
    assignments.push({
      jobId: job.id,
      jobCode: job.code,
      workerId: best.w.id,
      workerName: best.w.fullName,
      start: best.start,
      end: best.end,
      minutes: job.minutes,
    })
  }
  return { assignments, unassigned }
}
