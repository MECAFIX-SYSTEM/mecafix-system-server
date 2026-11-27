/**
 * installation-assignment.planner.ts - HÀM THUẦN (không đụng DB) cho luồng phân công tự động THI CÔNG.
 *  - Chọn thợ thi công (loại thợ trùng lịch gặp khách, ưu tiên thợ đã lắp khung, chia theo quy mô)
 *  - Chọn QC hiện trường (giữ QC trực xưởng, ưu tiên QC đã phụ trách dự án)
 *  - Mức cảnh báo "chưa có lịch thi công" (nhắc / vàng / đỏ)
 */
import { ProjectStatus } from '@prisma/client'
import { OrderScale } from '../system-config/auto-assignment.calculator'
import { BusySlot, WorkerCandidate, isFree, overlaps } from './production-assignment.planner'

const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000

/** Đơn vừa / lớn chia tối đa cho bấy nhiêu thợ */
export const MAX_INSTALL_WORKERS = 3
/** Cảnh báo vàng tối thiểu trước mốc dự kiến */
export const MIN_REMINDER_HOURS = 12

export interface InstallWorker extends WorkerCandidate {
  /** Khung giờ gặp khách đang giữ ở dự án KHÁC (đo, thi công) */
  customerBusy: BusySlot[]
  /** Đã trực tiếp lắp khung của chính dự án này */
  builtFrame: boolean
}

export interface InstallDoor {
  id: string
  code: string
}

export interface InstallSlot {
  doorId: string
  doorCode: string
  start: Date
  end: Date
  minutes: number
}

export interface InstallAssignment extends InstallSlot {
  workerId: string
  workerName: string
}

export interface InstallUnassigned {
  doorId: string
  doorCode: string
  reason: string
}

export interface InstallPlanResult {
  mode: 'SINGLE' | 'SPLIT'
  assignments: InstallAssignment[]
  unassigned: InstallUnassigned[]
  workers: { id: string; name: string; doors: number }[]
}

/** Ít task chưa làm nhất trước. Bằng nhau thì ưu tiên thợ đã lắp khung dự án này, rồi theo tên cho ổn định */
export const compareInstallWorkers = (a: InstallWorker, b: InstallWorker) =>
  a.load - b.load ||
  Number(b.builtFrame) - Number(a.builtFrame) ||
  a.fullName.localeCompare(b.fullName) ||
  a.id.localeCompare(b.id)

/** Chia mảng thành `parts` đoạn liên tiếp, kích thước chênh nhau tối đa 1 */
export function splitEvenly<T>(items: T[], parts: number): T[][] {
  const base = Math.floor(items.length / parts)
  const extra = items.length % parts
  const out: T[][] = []
  let index = 0
  for (let i = 0; i < parts; i++) {
    const size = base + (i < extra ? 1 : 0)
    out.push(items.slice(index, index + size))
    index += size
  }
  return out
}

/** Các bộ của 1 thợ chia đều khung giờ, nối tiếp nhau. null nếu ít hơn 1 phút / bộ. */
export function buildInstallSlots(start: Date, end: Date, doors: InstallDoor[]): InstallSlot[] | null {
  if (doors.length === 0) return []
  const totalMinutes = Math.floor((end.getTime() - start.getTime()) / MINUTE_MS)
  const slotMinutes = Math.floor(totalMinutes / doors.length)
  if (slotMinutes < 1) return null
  return doors.map((d, i) => {
    const s = new Date(start.getTime() + i * slotMinutes * MINUTE_MS)
    return {
      doorId: d.id,
      doorCode: d.code,
      start: s,
      end: new Date(s.getTime() + slotMinutes * MINUTE_MS),
      minutes: slotMinutes,
    }
  })
}

/**
 * Phân công thợ thi công theo từng bộ cửa.
 *  1. Loại thợ có lịch gặp khách (dự án khác) trùng khung [start, end].
 *  2. Xếp ưu tiên: thợ đã lắp khung dự án này > điểm bận thấp nhất.
 *  3. Đơn nhỏ hoặc chỉ 1 thợ rảnh: SINGLE (1 thợ nhận hết). Đơn vừa/lớn và >= 2 thợ rảnh: SPLIT (2-3 thợ, chia đều).
 *  4. Lượt 1: giao theo nhóm. Lượt 2 (MỚI): bộ nào thợ của nhóm bận việc nội bộ thì thử các thợ còn lại
 *     theo thứ tự ưu tiên, thợ nhận thêm không được trùng các ca đã giao cho chính họ.
 *     Không ai rảnh mới vào danh sách chưa giao.
 */
export function planInstallAssignments(
  workers: InstallWorker[],
  doors: InstallDoor[],
  start: Date,
  end: Date,
  scale: OrderScale,
): InstallPlanResult {
  const empty: InstallPlanResult = { mode: 'SINGLE', assignments: [], unassigned: [], workers: [] }
  if (doors.length === 0) return empty
  const failAll = (reason: string): InstallPlanResult => ({
    ...empty,
    unassigned: doors.map((d) => ({ doorId: d.id, doorCode: d.code, reason })),
  })

  const eligible = workers
    .filter((w) => !w.customerBusy.some((b) => overlaps(start, end, b.start, b.end)))
    .sort(compareInstallWorkers)
  if (eligible.length === 0) {
    return failAll('Mọi thợ thi công đều có lịch hẹn gặp khách trùng khung giờ thi công.')
  }

  let groups: { worker: InstallWorker; doors: InstallDoor[] }[]
  if (scale === 'SMALL' || eligible.length < 2) {
    const all = buildInstallSlots(start, end, doors)
    const best = (all && eligible.find((w) => all.every((s) => isFree(w, s.start, s.end)))) ?? eligible[0]
    groups = [{ worker: best, doors }]
  } else {
    const count = Math.min(MAX_INSTALL_WORKERS, eligible.length, doors.length)
    groups = splitEvenly(doors, count).map((chunk, i) => ({ worker: eligible[i], doors: chunk }))
  }

  const assignments: InstallAssignment[] = []
  const unassigned: InstallUnassigned[] = []
  const failed: InstallSlot[] = []
  /** Các ca đã giao trong lần chạy này, theo từng thợ (để thợ nhận thêm không bị chồng giờ) */
  const taken = new Map<string, BusySlot[]>()

  const take = (w: InstallWorker, s: InstallSlot) => {
    assignments.push({ ...s, workerId: w.id, workerName: w.fullName })
    const list = taken.get(w.id) ?? []
    list.push({ start: s.start, end: s.end })
    taken.set(w.id, list)
  }
  const canTake = (w: InstallWorker, s: InstallSlot) =>
    isFree(w, s.start, s.end) && !(taken.get(w.id) ?? []).some((b) => overlaps(s.start, s.end, b.start, b.end))

  // Lượt 1: giao theo nhóm
  for (const g of groups) {
    const slots = buildInstallSlots(start, end, g.doors)
    if (!slots) {
      for (const d of g.doors) {
        unassigned.push({ doorId: d.id, doorCode: d.code, reason: 'Quỹ giờ thi công không đủ chia cho các bộ cửa.' })
      }
      continue
    }
    for (const s of slots) {
      if (canTake(g.worker, s)) take(g.worker, s)
      else failed.push(s)
    }
  }

  // Lượt 2: bộ bị rớt thì thử thợ khác còn rảnh
  for (const s of failed) {
    const alt = eligible.find((w) => canTake(w, s))
    if (alt) take(alt, s)
    else {
      unassigned.push({
        doorId: s.doorId,
        doorCode: s.doorCode,
        reason: `Không có thợ thi công nào rảnh trong khung giờ của bộ ${s.doorCode}.`,
      })
    }
  }

  const perWorker = new Map<string, { id: string; name: string; doors: number }>()
  for (const a of assignments) {
    const cur = perWorker.get(a.workerId) ?? { id: a.workerId, name: a.workerName, doors: 0 }
    cur.doors += 1
    perWorker.set(a.workerId, cur)
  }
  return {
    mode: perWorker.size > 1 ? 'SPLIT' : 'SINGLE',
    assignments,
    unassigned,
    workers: [...perWorker.values()],
  }
}

// ---------------------------------------------------------------------------
// QC hiện trường
// ---------------------------------------------------------------------------
export interface InstallQcCandidate extends WorkerCandidate {
  /** Số dự án SẢN XUẤT (MANUFACTURING, dự án khác) đang giao QC này làm QC xưởng */
  productionLoad: number
}

export interface InstallQcPick {
  qc?: InstallQcCandidate
  reason: string
  reservedIds: string[]
}
/**
 * Chọn QC nghiệm thu hiện trường.
 *  - Giữ lại `required` QC trực xưởng: ưu tiên người đang gánh nhiều dự án sản xuất khác,
 *    bằng nhau thì giữ QC sản xuất của chính dự án này (xưởng đang cần họ).
 *  - Trong số còn lại, chỉ xét QC rảnh (không trùng lịch công trình khác).
 *  - Chọn QC có "điểm tải" thấp nhất = số dự án đang gánh + 1 nếu đã nhận khâu khác của CHÍNH dự án này
 *    (QC đi đo / QC sản xuất), để dàn đều QC giữa các công đoạn thay vì dồn về một người.
 *    Không còn QC nào khác thì vẫn dùng lại người đó.
 * @param ownIds [QC sản xuất của dự án, QC đi đo của dự án]
 */
export function pickInstallQc(
  qcs: InstallQcCandidate[],
  ownIds: (string | null | undefined)[],
  required: number,
  start: Date,
  end: Date,
): InstallQcPick {
  const own = new Set(ownIds.filter((id): id is string => !!id))
  const productionOwnId = ownIds[0] ?? null

  const reserveOrder = [...qcs].sort(
    (a, b) =>
      b.productionLoad - a.productionLoad ||
      Number(b.id === productionOwnId) - Number(a.id === productionOwnId) ||
      a.fullName.localeCompare(b.fullName),
  )
  const reservedIds = reserveOrder.slice(0, Math.max(0, required)).map((q) => q.id)
  const reserved = new Set(reservedIds)

  const candidates = qcs.filter((q) => !reserved.has(q.id))
  if (candidates.length === 0) {
    return {
      reason: `Phải giữ ${reservedIds.length} QC trực xưởng (đang có đơn sản xuất) nên không còn QC để ra công trình.`,
      reservedIds,
    }
  }
  const free = candidates.filter((q) => isFree(q, start, end))
  if (free.length === 0) {
    return { reason: 'Mọi QC còn lại đều trùng lịch công trình khác trong khung giờ thi công.', reservedIds }
  }

  const score = (q: InstallQcCandidate) => q.load + (own.has(q.id) ? 1 : 0)
  const best = [...free].sort(
    (a, b) =>
      score(a) - score(b) || a.load - b.load || a.fullName.localeCompare(b.fullName) || a.id.localeCompare(b.id),
  )[0]
  return {
    qc: best,
    reason: own.has(best.id)
      ? 'Không còn QC nào khác rảnh nên dùng lại QC đã phụ trách khâu khác của dự án'
      : 'QC rảnh đang gánh ít việc nhất',
    reservedIds,
  }
}
// ---------------------------------------------------------------------------
// Cảnh báo "chưa có lịch thi công chính thức"
// ---------------------------------------------------------------------------
export type ScheduleReminderLevel = 0 | 1 | 2 | 3

/**
 * 0 = chưa cần nhắc | 1 = xưởng xong sớm (READY_TO_SHIP) mà chưa có lịch
 * 2 = vàng: còn <= max(12h, nearPercent% quỹ giờ sản xuất) tới mốc dự kiến | 3 = đỏ: đã tới / quá mốc dự kiến
 */
export function computeScheduleReminderLevel(input: {
  status: ProjectStatus
  now: Date
  installAt: Date
  windowStart: Date
  nearPercent: number
}): ScheduleReminderLevel {
  const { status, now, installAt, windowStart, nearPercent } = input
  const remainingMs = installAt.getTime() - now.getTime()
  if (remainingMs <= 0) return 3
  const windowMs = Math.max(0, installAt.getTime() - windowStart.getTime())
  const thresholdMs = Math.max(MIN_REMINDER_HOURS * HOUR_MS, (windowMs * nearPercent) / 100)
  if (remainingMs <= thresholdMs) return 2
  return status === ProjectStatus.READY_TO_SHIP ? 1 : 0
}
