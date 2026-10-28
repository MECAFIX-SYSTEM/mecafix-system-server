/** Bề dày lưỡi cưa mặc định (mm) */
export const DEFAULT_KERF_MM = 3

/** Hao thêm cho mỗi đầu cắt vát 45° (mm): đầu 45° hao kerf + 1,2 */
export const ANGLE_45_EXTRA_LOSS_MM = 1.2

/** Sai số số học khi so sánh số thực (không phải dung sai nghiệp vụ) */
export const EPS = 1e-6

/** Số vòng tối đa khi dồn thanh giữa các cây (option1.improve) */
export const MAX_IMPROVE_PASSES = 100

/** Số nút tối đa khi tìm kiếm chính xác số cây ít nhất (chặn dự án quá lớn chạy quá lâu) */
export const MAX_SEARCH_NODES = 200_000
