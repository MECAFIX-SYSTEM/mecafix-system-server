/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion */
/**
- auto-assignment.calculator.ts - HÀM THUẦN (không đụng DB) áp dụng cấu hình vào luồng phân công tự động.
- Service phân công lấy config bằng AutoAssignmentConfigService.get() (hoặc snapshot lưu trên dự án) rồi gọi các hàm này.
 */
import { AutoAssignmentConfigValues } from './auto-assignment-config.defaults'
import { snapToWork } from '../productionAssignment/working-time.util'

const HOUR_MS = 3_600_000
const MINUTE_MS = 60_000
const VN_OFFSET_MS = 7 * HOUR_MS // Asia/Ho_Chi_Minh không có DST
const round2 = (n: number) => Math.round(n * 100) / 100

// ---------------------------------------------------------------------------
// 1 + 2. Quỹ thời gian, quy mô đơn, đơn gấp
// ---------------------------------------------------------------------------
export type OrderScale = 'SMALL' | 'MEDIUM' | 'LARGE'

export function getScaleRule(doorCount: number, cfg: AutoAssignmentConfigValues) {
  if (doorCount <= cfg.smallOrderMaxDoors) {
    return { scale: 'SMALL' as OrderScale, minHours: cfg.smallOrderMinHours }
  }
  if (doorCount <= cfg.mediumOrderMaxDoors) {
    return { scale: 'MEDIUM' as OrderScale, minHours: cfg.mediumOrderMinHours }
  }
  return { scale: 'LARGE' as OrderScale, minHours: cfg.largeOrderMinHours }
}

export interface TimeBudgetInput {
  /** Thời điểm bấm Xác nhận sản xuất (KHÔNG tính từ ngày tạo dự án / ngày đi đo) */
  confirmedAt: Date
  /** Ngày giờ hẹn bàn giao */
  handoverAt: Date
  /** Giờ hẹn lắp đặt đặc thù (chung cư / tòa nhà quy định). Có giá trị thì bỏ qua tỷ lệ chia */
  fixedInstallAt?: Date | null
}

export function computeTimeBudget(input: TimeBudgetInput, cfg: AutoAssignmentConfigValues) {
  const { confirmedAt, handoverAt, fixedInstallAt } = input
  const totalMs = handoverAt.getTime() - confirmedAt.getTime()
  const usedFixedInstall = !!fixedInstallAt

  const manufacturingDeadline = usedFixedInstall
    ? (fixedInstallAt as Date)
    : new Date(confirmedAt.getTime() + (totalMs * cfg.manufacturingPercent) / 100)

  return {
    totalHours: round2(totalMs / HOUR_MS),
    manufacturingHours: round2((manufacturingDeadline.getTime() - confirmedAt.getTime()) / HOUR_MS),
    installationHours: round2((handoverAt.getTime() - manufacturingDeadline.getTime()) / HOUR_MS),
    /** Hạn chót xưởng (manufacturingDeadline) */
    manufacturingDeadline,
    /** Hạn chót thi công = ngày giờ hẹn bàn giao */
    installationDeadline: handoverAt,
    usedFixedInstall,
  }
}

export function evaluateOrder(input: TimeBudgetInput & { doorCount: number }, cfg: AutoAssignmentConfigValues) {
  const rule = getScaleRule(input.doorCount, cfg)
  const budget = computeTimeBudget(input, cfg)
  const reasons: string[] = []

  if (budget.totalHours < rule.minHours) {
    reasons.push(`Tổng quỹ giờ ${budget.totalHours}h thấp hơn mức tối thiểu ${rule.minHours}h của đơn ${rule.scale}.`)
  }
  // Quỹ giờ riêng của xưởng so với phần trăm Sản xuất chuẩn của mức tối thiểu
  const standardManufacturingHours = round2((rule.minHours * cfg.manufacturingPercent) / 100)
  if (budget.manufacturingHours < standardManufacturingHours) {
    reasons.push(`Quỹ giờ xưởng ${budget.manufacturingHours}h thấp hơn mức chuẩn ${standardManufacturingHours}h.`)
  }

  const isUrgent = reasons.length > 0
  return { ...rule, ...budget, standardManufacturingHours, isUrgent, urgentReasons: reasons }
}

// ---------------------------------------------------------------------------
// 3a. Ca đo: khóa lịch thợ đo
// ---------------------------------------------------------------------------
/** Hai ca đo xung đột nếu cách nhau ít hơn thời gian khóa. Chạm biên (đúng 11:00 sau ca 08:00-11:00) là hợp lệ */
export function isSurveyConflict(a: Date, b: Date, cfg: AutoAssignmentConfigValues) {
  return Math.abs(a.getTime() - b.getTime()) < cfg.surveySlotLockMinutes * MINUTE_MS
}

/**
- Tìm thợ đo rảnh quanh giờ hẹn.
- @param busyStarts surveyorId -> giờ bắt đầu các ca đo đang giữ của thợ đó
- - Có thợ rảnh: trả danh sách thợ rảnh.
- - Tất cả kín lịch: gợi ý giờ trống tiếp theo = mốc kết thúc sớm nhất của các ca đang chặn.
-   Nếu chủ xưởng vẫn lưu giờ trùng thì đơn được đánh dấu "Chưa có người đo (Trùng lịch)" để xử lý thủ công.
 */
export function findSurveyorsForSlot(
  requestedAt: Date,
  busyStarts: Map<string, Date[]>,
  cfg: AutoAssignmentConfigValues,
) {
  const available: string[] = []
  const blockingEnds: number[] = []

  for (const [surveyorId, starts] of busyStarts) {
    const blockers = starts.filter((s) => isSurveyConflict(s, requestedAt, cfg))
    if (blockers.length === 0) available.push(surveyorId)
    else blockingEnds.push(Math.max(...blockers.map((s) => s.getTime() + cfg.surveySlotLockMinutes * MINUTE_MS)))
  }

  if (available.length > 0 || busyStarts.size === 0) {
    return { availableSurveyorIds: available, suggestedAt: null as Date | null, needsManualAssign: false }
  }
  return {
    availableSurveyorIds: [],
    suggestedAt: new Date(Math.min(...blockingEnds)),
    needsManualAssign: true,
  }
}

// ---------------------------------------------------------------------------
// 3a'. Ca thi công: cảnh báo trùng lịch giữa các dự án
// ---------------------------------------------------------------------------
const MAX_INSTALL_SUGGEST_ITERATIONS = 20

/**
 * Các dự án khác có giờ hẹn thi công cách giờ mới < installSlotLockMinutes là trùng ca.
 * Trùng thì gợi ý giờ gần nhất trống ca (đã đẩy vào giờ làm việc).
 */
export function planInstallSlot(
  installAt: Date,
  others: { code: string; at: Date }[],
  cfg: AutoAssignmentConfigValues,
) {
  const lockMs = cfg.installSlotLockMinutes * MINUTE_MS
  const conflicts = others.filter((o) => Math.abs(o.at.getTime() - installAt.getTime()) < lockMs)

  let suggestedAt: Date | null = null
  if (conflicts.length > 0) {
    let t = installAt.getTime()
    for (let i = 0; i < MAX_INSTALL_SUGGEST_ITERATIONS; i++) {
      const blockers = others.filter((o) => Math.abs(o.at.getTime() - t) < lockMs)
      if (blockers.length === 0) {
        suggestedAt = new Date(t)
        break
      }
      const next = Math.max(...blockers.map((b) => b.at.getTime())) + lockMs
      t = snapToWork(new Date(next), cfg).getTime()
    }
  }
  return { conflicts, suggestedAt }
}

// ---------------------------------------------------------------------------
// 3b. QC tại xưởng
// ---------------------------------------------------------------------------
/** Số QC bắt buộc giữ lại xưởng: có ít nhất 1 dự án MANUFACTURING thì giữ minQcOnWorkshop */
export function requiredWorkshopQc(manufacturingProjects: number, cfg: AutoAssignmentConfigValues) {
  return manufacturingProjects > 0 ? cfg.minQcOnWorkshop : 0
}

/** Số QC được phép điều đi khảo sát cùng thợ đo */
export function qcAvailableForSurvey(totalQc: number, manufacturingProjects: number, cfg: AutoAssignmentConfigValues) {
  return Math.max(0, totalQc - requiredWorkshopQc(manufacturingProjects, cfg))
}

// ---------------------------------------------------------------------------
// 3c. Cảnh báo "Sắp tới hạn"
// ---------------------------------------------------------------------------
/** Thời gian còn lại của chặng < nearDeadlinePercent% quỹ giờ được giao => thẻ việc chuyển nhãn vàng */
export function isNearDeadline(
  task: { plannedStartAt: Date; dueAt: Date },
  now: Date,
  cfg: AutoAssignmentConfigValues,
) {
  const total = task.dueAt.getTime() - task.plannedStartAt.getTime()
  const remaining = task.dueAt.getTime() - now.getTime()
  if (total <= 0 || remaining <= 0) return false // quá hạn là trạng thái khác, không phải "sắp tới hạn"
  return remaining < (total * cfg.nearDeadlinePercent) / 100
}

// ---------------------------------------------------------------------------
// 4. Khung giờ hành chính (cảnh báo mềm, KHÔNG khóa nút Lưu, KHÔNG trừ vào hạn chót)
// ---------------------------------------------------------------------------
const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

export function checkWorkingHours(at: Date, cfg: AutoAssignmentConfigValues) {
  const vn = new Date(at.getTime() + VN_OFFSET_MS)
  const minutes = vn.getUTCHours() * 60 + vn.getUTCMinutes()
  // Đúng giờ hết ca là hết ca (khớp snapToWork / getAssignWindow)
  const outside = minutes < toMinutes(cfg.workDayStart) || minutes >= toMinutes(cfg.workDayEnd)
  return {
    outsideWorkingHours: outside,
    warning: outside ? `Giờ hẹn nằm ngoài khung hành chính ${cfg.workDayStart} - ${cfg.workDayEnd}.` : null,
  }
}

// ---------------------------------------------------------------------------
// 5. Ca (đo / thi công) có nằm gọn trong giờ hành chính không (CẢNH BÁO MỀM)
// ---------------------------------------------------------------------------
const hm = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

const vnMinutesOfDay = (at: Date) => {
  const vn = new Date(at.getTime() + VN_OFFSET_MS)
  return vn.getUTCHours() * 60 + vn.getUTCMinutes()
}

export interface SlotFitResult {
  /** true = ca bắt đầu trong giờ làm VÀ còn đủ phút tới hết ca */
  fits: boolean
  outsideWorkingHours: boolean
  lockMinutes: number
  /** Độ dài 1 ngày làm việc (phút) */
  shiftMinutes: number
  /** Số phút còn lại từ giờ hẹn tới hết ca (0 nếu ngoài giờ) */
  availableMinutes: number
  /** Số phút ca còn thiếu so với giờ làm */
  shortfallMinutes: number
  warning: string | null
}

/**
 * Ví dụ ca làm 08:00-11:00 (180 phút), ca đo khóa 180 phút:
 *  - hẹn 08:00 -> vừa đủ, không cảnh báo
 *  - hẹn 09:00 -> còn 120 phút, thiếu 60 phút -> cảnh báo
 */
export function checkSlotFitsWorkDay(
  at: Date,
  lockMinutes: number,
  cfg: Pick<AutoAssignmentConfigValues, 'workDayStart' | 'workDayEnd'>,
  label = 'Ca',
): SlotFitResult {
  const startMin = toMinutes(cfg.workDayStart)
  const endMin = toMinutes(cfg.workDayEnd)
  const shiftMinutes = Math.max(0, endMin - startMin)
  const atMin = vnMinutesOfDay(at)
  const outside = atMin < startMin || atMin >= endMin
  const availableMinutes = outside ? 0 : endMin - atMin
  const shortfallMinutes = outside ? lockMinutes : Math.max(0, lockMinutes - availableMinutes)

  let warning: string | null = null
  if (outside) {
    warning = `${label} bắt đầu ${hm(atMin)} nằm ngoài giờ hành chính ${cfg.workDayStart} - ${cfg.workDayEnd}.`
  } else if (lockMinutes > shiftMinutes) {
    warning =
      `${label} khóa ${lockMinutes} phút nhưng cả ngày làm việc (${cfg.workDayStart} - ${cfg.workDayEnd}) chỉ có ${shiftMinutes} phút: ` +
      'ca không thể làm gọn trong 1 ngày, phần còn lại sẽ tràn sang ngày sau.'
  } else if (shortfallMinutes > 0) {
    warning =
      `${label} bắt đầu ${hm(atMin)} cần ${lockMinutes} phút nhưng chỉ còn ${availableMinutes} phút tới hết ca ${cfg.workDayEnd} ` +
      `(thiếu ${shortfallMinutes} phút). Hãy hẹn sớm hơn, giảm thời gian ca hoặc kéo dài giờ làm.`
  }

  return {
    fits: !outside && shortfallMinutes === 0,
    outsideWorkingHours: outside,
    lockMinutes,
    shiftMinutes,
    availableMinutes,
    shortfallMinutes,
    warning,
  }
}

/** Thời điểm `now` đang ở đâu trong ca: dùng cho cảnh báo "sắp hết ca" */
export function getShiftState(
  now: Date,
  cfg: Pick<AutoAssignmentConfigValues, 'workDayStart' | 'workDayEnd' | 'shiftEndWarningMinutes'>,
) {
  const startMin = toMinutes(cfg.workDayStart)
  const endMin = toMinutes(cfg.workDayEnd)
  const atMin = vnMinutesOfDay(now)
  const insideShift = atMin >= startMin && atMin < endMin
  const remainingMinutes = insideShift ? endMin - atMin : 0
  const nearShiftEnd = insideShift && cfg.shiftEndWarningMinutes > 0 && remainingMinutes <= cfg.shiftEndWarningMinutes
  return { insideShift, remainingMinutes, nearShiftEnd }
}

/** Cảnh báo mềm về chính bộ cấu hình (không phụ thuộc dự án nào) */
export function buildConfigWarnings(cfg: AutoAssignmentConfigValues): string[] {
  const out: string[] = []
  const shift = toMinutes(cfg.workDayEnd) - toMinutes(cfg.workDayStart)
  if (shift <= 0) return out

  if (cfg.surveySlotLockMinutes > shift) {
    out.push(
      `Ca đo khóa ${cfg.surveySlotLockMinutes} phút dài hơn cả ngày làm việc (${shift} phút, ${cfg.workDayStart} - ${cfg.workDayEnd}): mọi ca đo đều tràn sang ngày sau.`,
    )
  } else if (cfg.surveySlotLockMinutes === shift) {
    out.push(
      `Ca đo khóa ${cfg.surveySlotLockMinutes} phút bằng đúng cả ngày làm việc: mỗi thợ chỉ có 1 ca đo/ngày và phải hẹn đúng ${cfg.workDayStart}.`,
    )
  }
  if (cfg.installSlotLockMinutes > shift) {
    out.push(
      `Ca thi công khóa ${cfg.installSlotLockMinutes} phút dài hơn cả ngày làm việc (${shift} phút): mọi ca thi công đều tràn sang ngày sau.`,
    )
  } else if (cfg.installSlotLockMinutes === shift) {
    out.push(
      `Ca thi công khóa ${cfg.installSlotLockMinutes} phút bằng đúng cả ngày làm việc: chỉ hẹn đúng ${cfg.workDayStart} mới đủ giờ.`,
    )
  }
  if (cfg.shiftEndWarningMinutes > 0 && cfg.shiftEndWarningMinutes * 2 >= shift) {
    out.push(
      `Ngưỡng cảnh báo cuối ca ${cfg.shiftEndWarningMinutes} phút chiếm từ 50% ngày làm việc (${shift} phút): gần như lúc nào chốt sản xuất cũng bị cảnh báo.`,
    )
  }
  return out
}
