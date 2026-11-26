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
  minQcOnWorkshop: number
  nearDeadlinePercent: number
  workDayStart: string
  workDayEnd: string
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
  minQcOnWorkshop: 1,
  nearDeadlinePercent: 25,
  workDayStart: '08:00',
  workDayEnd: '17:00',
}

export const AUTO_ASSIGNMENT_CONFIG_KEYS = Object.keys(
  DEFAULT_AUTO_ASSIGNMENT_CONFIG,
) as (keyof AutoAssignmentConfigValues)[]
