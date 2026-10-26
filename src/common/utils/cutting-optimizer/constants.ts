/** Bề dày lưỡi cưa mặc định (mm) */
export const DEFAULT_KERF_MM = 3

/** Hao thêm cho mỗi đầu cắt vát 45° (mm): đầu 45° hao kerf + 1,2 */
export const ANGLE_45_EXTRA_LOSS_MM = 1.2

/** Thông báo hiển thị cho chủ xưởng khi Option 2 phải hạ cấp về Option 1 */
export const FALLBACK_NOTICE =
  'Số đo công trình này không cắt ra được phôi cất kho. Hệ thống đã tự động cắt vắt kiệt để tiết kiệm tiền vật tư cho xưởng!'

/** Sai số số học khi so sánh số thực (không phải dung sai nghiệp vụ) */
export const EPS = 1e-6

/** Số vòng tối đa của bước dàn đều đoạn dư ở Option 1 */
export const MAX_IMPROVE_PASSES = 500
