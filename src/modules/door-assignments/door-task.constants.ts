import { ProjectStatus, TaskStatus, TaskType } from '@prisma/client'

/** 3 giai đoạn giao việc theo từng bộ cửa */
export type AssignKind = 'FRAME' | 'SITE' | 'CLEANING'

/** Task giao theo TỪNG BỘ CỬA (nhiều thợ / 1 project, mỗi bộ cửa 1 thợ + 1 khung giờ) */
export const DOOR_TASK_TYPES: TaskType[] = [
  TaskType.FRAME_ASSEMBLY,
  TaskType.ON_SITE_INSTALLATION,
  TaskType.HANDOVER_CLEANING,
]

/**
 * Task sản xuất ở xưởng: KHÔNG có lịch hẹn với khách nên không khóa theo ngày/giờ hẹn.
 * Thợ được giao là thấy và bấm bắt đầu ngay (miễn trạng thái dự án cho phép, kiểm ở startWorkTask).
 * plannedStartAt của các task này chỉ dùng để chia khung giờ và tránh xếp trùng thợ.
 */
export const NO_APPOINTMENT_TASK_TYPES: TaskType[] = [TaskType.CUT_ALUMINUM, TaskType.FRAME_ASSEMBLY]

/** Task còn "chiếm lịch" của thợ (dùng để kiểm tra trùng giờ) */
export const ACTIVE_TASK_STATUSES: TaskStatus[] = [TaskStatus.TODO, TaskStatus.IN_PROGRESS, TaskStatus.REWORK]

/** Trạng thái dự án cho phép giao / bắt đầu / báo xong / QC việc vệ sinh bàn giao (giữ nguyên, dùng ở projects.service) */
export const CLEANING_PROJECT_STATUSES: ProjectStatus[] = [ProjectStatus.INSTALLING]

/**
 * Trạng thái dự án cho phép XẾP LỊCH (giao việc) từng giai đoạn.
 * Từ PRODUCTION_CONFIRMED (đã nhận cọc, chốt làm) là xếp lịch trước được.
 * Việc BẮT ĐẦU làm vẫn bị chặn theo trạng thái ở projects.service.startWorkTask
 * (lắp khung: MANUFACTURING, thi công: INSTALLING, vệ sinh: CLEANING_PROJECT_STATUSES).
 * Muốn xếp lịch cả khi mới QUOTED thì thêm ProjectStatus.QUOTED vào các mảng bên dưới.
 */
export const DOOR_TASK_PLANNING_STATUSES: Record<AssignKind, ProjectStatus[]> = {
  FRAME: [ProjectStatus.MANUFACTURING],
  SITE: [ProjectStatus.MANUFACTURING, ProjectStatus.READY_TO_SHIP, ProjectStatus.INSTALLING],
  // Cho xếp lịch trước từ lúc sản xuất, nhưng thợ chỉ bắt đầu được khi INSTALLING
  CLEANING: [ProjectStatus.MANUFACTURING, ProjectStatus.READY_TO_SHIP, ProjectStatus.INSTALLING],
}

/** Tên việc dùng trong thông báo cho task theo bộ cửa */
export const DOOR_TASK_WORK_NAME: Record<string, string> = {
  FRAME_ASSEMBLY: 'lắp khung',
  ON_SITE_INSTALLATION: 'thi công',
  HANDOVER_CLEANING: 'vệ sinh bàn giao',
}

export const TASK_TYPE_TO_KIND: Partial<Record<TaskType, AssignKind>> = {
  [TaskType.FRAME_ASSEMBLY]: 'FRAME',
  [TaskType.ON_SITE_INSTALLATION]: 'SITE',
  [TaskType.HANDOVER_CLEANING]: 'CLEANING',
}

export const isTaskOverdue = (
  t: { dueAt: Date | null; completedAt: Date | null; status: TaskStatus },
  now = new Date(),
) => t.dueAt !== null && t.dueAt.getTime() < now.getTime() && t.completedAt === null && t.status !== TaskStatus.DONE

/**
 * Đã tới giờ bắt đầu dự kiến mà thợ vẫn chưa bấm bắt đầu.
 * Việc sản xuất (cắt nhôm, lắp khung) không có lịch hẹn khách nên KHÔNG BAO GIỜ "trễ giờ bắt đầu"
 * (truyền taskType để được miễn, giống getStartGate).
 */
export const isTaskLateStart = (
  t: { plannedStartAt: Date | null; startedAt: Date | null; status: TaskStatus; taskType?: TaskType },
  now = new Date(),
) =>
  !(t.taskType && NO_APPOINTMENT_TASK_TYPES.includes(t.taskType)) &&
  t.plannedStartAt !== null &&
  t.startedAt === null &&
  t.status === TaskStatus.TODO &&
  t.plannedStartAt.getTime() < now.getTime()

/** Sai lệch đồng hồ cho phép khi so "giờ bắt đầu" */
export const START_TOLERANCE_MS = 60_000

const VN_OFFSET_MS = 7 * 3_600_000 // Asia/Ho_Chi_Minh không có DST
const DAY_MS = 86_400_000

/** 00:00 (giờ VN) của ngày chứa thời điểm d */
export const startOfVnDay = (d: Date) =>
  new Date(Math.floor((d.getTime() + VN_OFFSET_MS) / DAY_MS) * DAY_MS - VN_OFFSET_MS)

/**
 * Cổng bắt đầu của task TODO:
 *  - isBeforeStartDay: chưa tới NGÀY hẹn (theo giờ VN) -> không được thấy / không được nhận
 *  - canStartNow: đã tới GIỜ hẹn (trừ sai lệch đồng hồ) -> được bấm bắt đầu
 *
 * Task sản xuất (cắt nhôm, lắp khung) không có hẹn khách nên LUÔN mở: truyền taskType để được miễn cổng.
 */
export function getStartGate(
  t: { status: TaskStatus; plannedStartAt: Date | null; taskType?: TaskType },
  now = new Date(),
): { canStartNow: boolean; startsInSeconds: number; isBeforeStartDay: boolean; startDayOpensAt: Date | null } {
  const noAppointment = !!t.taskType && NO_APPOINTMENT_TASK_TYPES.includes(t.taskType)
  if (noAppointment || t.status !== TaskStatus.TODO || !t.plannedStartAt) {
    return { canStartNow: true, startsInSeconds: 0, isBeforeStartDay: false, startDayOpensAt: null }
  }
  const startDayOpensAt = startOfVnDay(t.plannedStartAt)
  const diffMs = t.plannedStartAt.getTime() - START_TOLERANCE_MS - now.getTime()
  return {
    canStartNow: diffMs <= 0,
    startsInSeconds: Math.max(0, Math.ceil(diffMs / 1000)),
    isBeforeStartDay: now.getTime() < startDayOpensAt.getTime(),
    startDayOpensAt,
  }
}
