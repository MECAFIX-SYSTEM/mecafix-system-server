import { BadRequestException } from '@nestjs/common'
import { AluminumSystem } from '@prisma/client'

/**
 * Chiều dài cây nhôm nguyên (mm) mặc định theo hệ nhôm.
 * Hệ không có trong bảng (OTHER_SYSTEM) bắt buộc phải truyền chiều dài khi khai báo cây.
 */
export const DEFAULT_STANDARD_LENGTH_MM: Partial<Record<AluminumSystem, number>> = {
  [AluminumSystem.XINGFA_65]: 5800,
}

export function resolveStandardLengthMm(system: AluminumSystem, provided?: number): number {
  const length = provided ?? DEFAULT_STANDARD_LENGTH_MM[system]
  if (length === undefined) {
    throw new BadRequestException(
      `Hệ nhôm ${system} không có chiều dài mặc định, bắt buộc phải truyền standardLengthMm!`,
    )
  }
  return length
}
