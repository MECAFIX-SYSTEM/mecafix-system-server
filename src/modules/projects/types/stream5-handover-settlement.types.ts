/**
 * @file stream5-handover-settlement.types.ts
 * @description Định nghĩa các kiểu dữ liệu và mô hình thực thể thuần (Pure TypeScript Types)
 *              cho Luồng 5: Vệ sinh bàn giao, nghiệm thu chủ nhà & Quyết toán tài chính lợi nhuận thực tế.
 * @note File này CHỈ chứa interface và type definitions. Trình biên dịch TypeScript sẽ xóa bỏ 100%
 *       khi build sang JavaScript (Type Erasure), đảm bảo KHÔNG ảnh hưởng đến runtime hay hiệu năng VPS.
 */

/**
 * 3 Tiêu chí nghiệm thu vệ sinh & bàn giao nội bộ trước khi bàn giao cho chủ nhà
 */
export interface HandoverCleaningCriteria {
  /** Đã lột sạch hoàn toàn băng keo, màng nilon bảo vệ trên toàn bộ khung nhôm và kính */
  protectiveFilmRemoved: boolean
  /** Kính được lau sạch trong 2 mặt, cạo sạch keo silicone thừa, hút bụi rãnh ray trượt */
  cleanedAndPolished: boolean
  /** Đầy đủ bộ phụ kiện bàn giao: chìa khóa cơ, nắp chụp lỗ vít, hít/chặn cửa */
  accessoriesAndKeysComplete: boolean
  /** Ghi chú bổ sung của QC nếu có */
  notes?: string
}

/**
 * Danh mục phụ kiện bàn giao kèm theo từng bộ cửa
 */
export interface HandoverAccessoryItem {
  accessoryType: 'MECHANICAL_KEY' | 'SCREW_HOLE_CAP' | 'DOOR_STOPPER' | 'REMOTE_CONTROL' | 'USER_MANUAL'
  labelVi: string
  quantity: number
  unit: string
  isDelivered: boolean
}

/**
 * Quy chuẩn thời hạn bảo hành tiêu chuẩn theo từng thành phần cấu kiện
 */
export interface ComponentWarrantyPeriod {
  componentType: 'ALUMINUM_PROFILE' | 'HARDWARE_ACCESSORY' | 'TEMPERED_GLASS' | 'SILICONE_WATERPROOFING'
  labelVi: string
  durationMonths: number
  warrantyConditions: string
}

/**
 * Mô hình bóc tách dữ liệu quyết toán tài chính & tính toán lợi nhuận gộp thực tế của công trình
 */
export interface FinancialSettlementBreakdown {
  projectId: string
  projectCode: string
  customerName: string
  /** Tổng giá trị hợp đồng đã chốt với khách hàng */
  totalQuotedAmount: number
  /** Số tiền đặt cọc khách hàng đã thanh toán */
  depositPaidAmount: number
  /** Số tiền còn lại khách hàng cần thanh toán khi bàn giao */
  remainingBalanceToCollect: number
  /** Chi phí vật tư thực tế (nhôm xuất kho + kính đặt xưởng kính) */
  actualMaterialCost: number
  /** Chi phí nhân công thực tế (công thợ gia công xưởng + công thợ lắp đặt hiện trường) */
  actualLaborCost: number
  /** Chi phí phụ liệu & chi phí phát sinh tại hiện trường (keo, vít, giàn giáo, vận chuyển) */
  actualSiteExpenses: number
  /** Lợi nhuận gộp thực tế (Gross Profit = totalQuotedAmount - (material + labor + siteExpenses)) */
  actualGrossProfit: number
  /** Tỷ suất lợi nhuận gộp thực tế (%) */
  grossProfitMarginPercent: number
  settledAt?: string
}

/**
 * Biên bản kiểm định chất lượng bàn giao cho từng bộ cửa
 */
export interface HandoverDoorInspectionRecord {
  doorId: string
  doorCode: string
  projectId: string
  inspectorId: string
  inspectorName?: string
  checkItems: HandoverCleaningCriteria
  isPassed: boolean
  failReason?: string | null
  evidenceKeys: string[]
  inspectedAt: string
}

/**
 * Tổng hợp trạng thái nghiệm thu bàn giao toàn bộ cửa trong công trình
 */
export interface ProjectHandoverReadinessSummary {
  projectId: string
  projectCode: string
  totalDoors: number
  handoverPassedDoors: number
  handoverRejectedDoors: number
  handoverPendingDoors: number
  /** Cờ cho phép Chủ xưởng bấm Hoàn tất bàn giao (chỉ true khi 100% cửa đạt PASSED) */
  readyForCompleteHandover: boolean
  completionRatePercent: number
}
