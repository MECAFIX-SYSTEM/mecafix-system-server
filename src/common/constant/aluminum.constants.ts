import { BadRequestException } from '@nestjs/common'
import { AluminumSystem, DoorType, ProfileRole } from '@prisma/client'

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

/**
 * Số thanh đứng / ngang cho 1 bộ, tự suy ra từ loại cửa + vai trò.
 * - Khung bao cửa đi (CASEMENT_DOOR + FRAME): 2 đứng, 1 ngang (không có ngưỡng dưới)
 * - Còn lại: 2 đứng, 2 ngang
 */
export function resolveProfileQuantities(
  doorType: DoorType,
  role: ProfileRole,
): { verticalQty: number; horizontalQty: number } {
  const isDoorFrame = doorType === DoorType.CASEMENT_DOOR && role === ProfileRole.FRAME
  return { verticalQty: 2, horizontalQty: isDoorFrame ? 1 : 2 }
}
