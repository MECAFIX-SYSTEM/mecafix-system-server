import { TaskStatus, TaskType } from '@prisma/client'

/** Task giao theo TỪNG BỘ CỬA (nhiều thợ / 1 project, mỗi bộ cửa 1 thợ + 1 hạn) */
export const DOOR_TASK_TYPES: TaskType[] = [TaskType.FRAME_ASSEMBLY, TaskType.ON_SITE_INSTALLATION]

/** Tên việc dùng trong thông báo cho task theo bộ cửa */
export const DOOR_TASK_WORK_NAME: Record<string, string> = {
  FRAME_ASSEMBLY: 'lắp khung',
  ON_SITE_INSTALLATION: 'thi công',
}

export const isTaskOverdue = (
  t: { dueAt: Date | null; completedAt: Date | null; status: TaskStatus },
  now = new Date(),
) =>
  t.dueAt !== null &&
  t.dueAt.getTime() < now.getTime() &&
  t.completedAt === null &&
  t.status !== TaskStatus.DONE &&
  t.status !== TaskStatus.CANCELLED
