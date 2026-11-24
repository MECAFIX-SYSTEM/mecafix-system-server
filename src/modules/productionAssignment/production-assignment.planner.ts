/**
 * production-assignment.planner.ts - HÀM THUẦN (không đụng DB) cho luồng phân công tự động khi đi sản xuất.
 *
 * Chia quỹ giờ sản xuất (từ lúc chốt đến hạn chót xưởng) thành 2 chặng:
 *   Chặng 1: kiểm tra nhôm + cắt nhôm (1 thợ cắt + 1 QC)
 *   Chặng 2: lắp khung (1 thợ lắp, người khác, ít việc nhất)
 * Chặng 2 chia đều quỹ giờ cho từng bộ cửa (đúng cách tính "tổng quỹ giờ / số bộ cửa" ở mục 5 tài liệu).
 */

const MINUTE_MS = 60_000

/** % quỹ giờ sản xuất dành cho chặng 1 (kiểm tra + cắt). Phần còn lại là chặng lắp khung. */
export const CUTTING_SHARE_PERCENT = 40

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

export interface StagePlan {
  cuttingStart: Date
  cuttingEnd: Date
  frameStart: Date
  frameEnd: Date
  cuttingMinutes: number
  frameMinutes: number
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

/** Chia [start, deadline] thành chặng cắt và chặng lắp khung (làm tròn xuống phút để không vượt hạn chót) */
export function splitManufacturingWindow(
  start: Date,
  deadline: Date,
  cuttingPercent = CUTTING_SHARE_PERCENT,
): StagePlan {
  const totalMinutes = Math.floor((deadline.getTime() - start.getTime()) / MINUTE_MS)
  if (totalMinutes < 2) throw new Error('Quỹ giờ sản xuất quá ngắn để chia 2 chặng.')
  const cuttingMinutes = Math.max(1, Math.min(totalMinutes - 1, Math.floor((totalMinutes * cuttingPercent) / 100)))
  const frameMinutes = totalMinutes - cuttingMinutes
  const cuttingEnd = new Date(start.getTime() + cuttingMinutes * MINUTE_MS)
  return {
    cuttingStart: start,
    cuttingEnd,
    frameStart: cuttingEnd,
    frameEnd: new Date(cuttingEnd.getTime() + frameMinutes * MINUTE_MS),
    cuttingMinutes,
    frameMinutes,
  }
}

/** Chia đều chặng lắp khung cho từng bộ cửa, nối tiếp nhau. null nếu quỹ giờ ít hơn 1 phút / bộ. */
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
 * Giao các bộ cửa cho thợ lắp khung.
 *  - SINGLE: có 1 thợ rảnh ở MỌI khung giờ -> giao hết cho thợ ít việc nhất (đúng tài liệu: 1 thợ lắp khung).
 *  - SPLIT : không ai rảnh trọn chặng -> mỗi bộ giao cho thợ rảnh, ít việc nhất ở khung giờ của bộ đó.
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
