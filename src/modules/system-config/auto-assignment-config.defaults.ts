/** Cấu hình mặc định (cũng là giá trị của nút "Khôi phục mặc định") */
export interface AutoAssignmentConfigValues {
  manufacturingPercent: number
  installationPercent: number
  smallOrderMaxDoors: number
  mediumOrderMaxDoors: number
  smallOrderMinHours: number
  mediumOrderMinHours: number
  largeOrderMinHours: number
  surveySlotLockMinutes: number
  /** Thời gian khóa 1 ca thi công (phút): 2 dự án hẹn thi công cách nhau ít hơn số này thì cảnh báo trùng ca */
  installSlotLockMinutes: number
  minQcOnWorkshop: number
  nearDeadlinePercent: number
  workDayStart: string
  workDayEnd: string
  /** Chốt sản xuất trong N phút trước giờ hết ca thì báo chủ xưởng (0 = tắt) */
  shiftEndWarningMinutes: number
}

export const AUTO_ASSIGNMENT_CONFIG_ID = 'default'

export const DEFAULT_AUTO_ASSIGNMENT_CONFIG: AutoAssignmentConfigValues = {
  manufacturingPercent: 60,
  installationPercent: 40,
  smallOrderMaxDoors: 4,
  mediumOrderMaxDoors: 10,
  smallOrderMinHours: 48, // 2 ngày
  mediumOrderMinHours: 96, // 4 ngày
  largeOrderMinHours: 144, // 6 ngày
  surveySlotLockMinutes: 180, // 3 tiếng
  installSlotLockMinutes: 240, // 4 tiếng
  minQcOnWorkshop: 1,
  nearDeadlinePercent: 25,
  workDayStart: '08:00',
  workDayEnd: '17:30', // khớp schema.prisma (trước là 17:00)
  shiftEndWarningMinutes: 60,
}

export const AUTO_ASSIGNMENT_CONFIG_KEYS = Object.keys(
  DEFAULT_AUTO_ASSIGNMENT_CONFIG,
) as (keyof AutoAssignmentConfigValues)[]
