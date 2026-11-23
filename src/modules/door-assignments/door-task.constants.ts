import { ProjectStatus, TaskStatus, TaskType } from '@prisma/client'

/** 3 giai đoạn giao việc theo từng bộ cửa */
export type AssignKind = 'FRAME' | 'SITE' | 'CLEANING'

/** Task giao theo TỪNG BỘ CỬA (nhiều thợ / 1 project, mỗi bộ cửa 1 thợ + 1 khung giờ) */
export const DOOR_TASK_TYPES: TaskType[] = [
  TaskType.FRAME_ASSEMBLY,
  TaskType.ON_SITE_INSTALLATION,
  TaskType.HANDOVER_CLEANING,
]

/** Task còn "chiếm lịch" của thợ (dùng để kiểm tra trùng giờ) */
export const ACTIVE_TASK_STATUSES: TaskStatus[] = [TaskStatus.TODO, TaskStatus.IN_PROGRESS, TaskStatus.REWORK]

/** Trạng thái dự án cho phép giao / bắt đầu / báo xong / QC việc vệ sinh bàn giao (giữ nguyên, dùng ở projects.service) */
export const CLEANING_PROJECT_STATUSES: ProjectStatus[] = [
  ProjectStatus.INSTALLING,
  ProjectStatus.QC_PASSED,
  ProjectStatus.HANDING_OVER,
]

/**
 * Trạng thái dự án cho phép XẾP LỊCH (giao việc) từng giai đoạn.
 * Từ PRODUCTION_CONFIRMED (đã nhận cọc, chốt làm) là xếp lịch trước được.
 * Việc BẮT ĐẦU làm vẫn bị chặn theo trạng thái ở projects.service.startWorkTask
 * (lắp khung: MANUFACTURING, thi công: INSTALLING, vệ sinh: CLEANING_PROJECT_STATUSES).
 * Muốn xếp lịch cả khi mới QUOTED thì thêm ProjectStatus.QUOTED vào các mảng bên dưới.
 */
export const DOOR_TASK_PLANNING_STATUSES: Record<AssignKind, ProjectStatus[]> = {
  FRAME: [ProjectStatus.PRODUCTION_CONFIRMED, ProjectStatus.MANUFACTURING],
  SITE: [
    ProjectStatus.PRODUCTION_CONFIRMED,
    ProjectStatus.MANUFACTURING,
    ProjectStatus.READY_TO_SHIP,
    ProjectStatus.INSTALLING,
  ],
  CLEANING: [
    ProjectStatus.PRODUCTION_CONFIRMED,
    ProjectStatus.MANUFACTURING,
    ProjectStatus.READY_TO_SHIP,
    ProjectStatus.INSTALLING,
    ProjectStatus.QC_PASSED,
    ProjectStatus.HANDING_OVER,
  ],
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

/** Đã tới giờ bắt đầu dự kiến mà thợ vẫn chưa bấm bắt đầu */
export const isTaskLateStart = (
  t: { plannedStartAt: Date | null; startedAt: Date | null; status: TaskStatus },
  now = new Date(),
) =>
  t.plannedStartAt !== null &&
  t.startedAt === null &&
  t.status === TaskStatus.TODO &&
  t.plannedStartAt.getTime() < now.getTime()
