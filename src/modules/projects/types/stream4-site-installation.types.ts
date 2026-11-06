/**
 * @file stream4-site-installation.types.ts
 * @description Định nghĩa các kiểu dữ liệu và mô hình thực thể thuần (Pure TypeScript Types)
 *              cho Luồng 4: Thi công lắp đặt tại công trình & Kiểm định chất lượng hiện trường (Site QC).
 * @note File này CHỈ chứa interface và type definitions. Trình biên dịch TypeScript sẽ xóa bỏ 100%
 *       khi build sang JavaScript (Type Erasure), đảm bảo KHÔNG ảnh hưởng đến runtime hay hiệu năng VPS.
 */

/**
 * 3 Giai đoạn thi công lắp đặt tại công trình theo quy chuẩn kỹ thuật MecaFix
 */
export type SiteInstallationStage =
  | 'FRAME_FIXED' // Giai đoạn 1: Cố định khung bao vào tường, cân nivo, bơm keo bọt nở
  | 'HARDWARE_INSTALLED' // Giai đoạn 2: Lắp cánh, bắt bản lề, tay nắm, khóa chốt, căn chỉnh đóng mở
  | 'GLASS_SEALED' // Giai đoạn 3: Bắn keo silicone chống thấm viền tường và đường nẹp kính

/**
 * Danh mục 4 Góc ảnh vàng bắt buộc (4 Golden Shots) khi nghiệm thu hiện trường
 */
export type SiteQcPhotoAngle =
  | 'OVERALL' // Ảnh toàn cảnh bộ cửa khi đóng kín (chứng minh đúng mẫu mã, form dáng)
  | 'FRAME_CORNERS' // Ảnh cận cảnh góc ép nhôm 45 độ (chứng minh mối ghép kín khít, không lệch mí)
  | 'DRAINAGE' // Ảnh lỗ thoát nước mưa trên ray khung bao (chứng minh không bị tắc keo)
  | 'WALL_JOINT' // Ảnh đường keo silicone tiếp giáp tường (chứng minh keo miết mịn, chống ngấm nước)

/**
 * Chi tiết yêu cầu kỹ thuật cho từng góc ảnh minh chứng hiện trường
 */
export interface SiteQcPhotoRequirement {
  angle: SiteQcPhotoAngle
  labelVi: string
  recommendedDistanceMeters: string
  inspectionPurpose: string
  isMandatory: boolean
}

/**
 * Tiêu chuẩn dung sai kỹ thuật khi lắp đặt cửa nhôm kính tại hiện trường
 */
export interface SiteInstallationTolerance {
  /** Dung sai độ lệch thẳng đứng theo thước thủy (nivo) tối đa (mm) */
  maxVerticalNivoDeviationMm: number
  /** Dung sai độ chéo góc khung cửa tối đa (mm) */
  maxDiagonalToleranceMm: number
  /** Chiều dày tiêu chuẩn của đường keo silicone chống thấm tiếp giáp tường (mm) */
  siliconeJointWidthMm: {
    min: number
    max: number
  }
  /** Khoảng cách tiêu chuẩn giữa các điểm bắt vít/tắc kê cố định khung vào tường (mm) */
  screwAnchoringPitchMm: number
}

/**
 * Cấu trúc dữ liệu ghi nhận tiến độ lắp đặt của từng bộ cửa tại công trình
 */
export interface SiteDoorProgressItem {
  doorId: string
  doorCode: string
  projectId: string
  assignedInstallerId: string | null
  installerName?: string
  currentStage: SiteInstallationStage | 'NOT_STARTED' | 'COMPLETED'
  isFrameFixed: boolean
  isHardwareInstalled: boolean
  isGlassSealed: boolean
  siteQcStatus: 'PENDING' | 'PASSED' | 'REJECTED'
  estimatedDurationMinutes?: number
  actualDurationMinutes?: number
  completedAt?: string | null
}

/**
 * Bộ 4 tiêu chí đánh giá nghiệm thu kỹ thuật hiện trường (Site QC Checklist)
 */
export interface SiteQcTechnicalChecklist {
  /** Khung vuông góc, thẳng đứng nivo, bắt vít tắc kê chắc chắn vào tường */
  frameAndFixing: boolean
  /** Thẩm mỹ nhôm sơn tĩnh điện đồng màu, góc ghép kín khít không trầy xước */
  aestheticsAndJoints: boolean
  /** Vận hành đóng mở nhẹ nhàng, cánh không xệ, khóa chốt khớp trơn tru */
  operation: boolean
  /** Lỗ thoát nước thông thoáng, đường keo silicone chống thấm nước tuyệt đối */
  waterproofing: boolean
  /** Ghi chú bổ sung của kiểm định viên nếu có */
  notes?: string
}

/**
 * Cấu trúc tổng hợp dữ liệu biên bản kiểm định chất lượng hiện trường
 */
export interface SiteQcInspectionRecord {
  ticketId: string
  projectId: string
  doorId: string
  inspectorId: string
  inspectorName?: string
  checkItems: SiteQcTechnicalChecklist
  isPassed: boolean
  failReason?: string | null
  evidenceKeys: string[]
  inspectedAt: string
}
