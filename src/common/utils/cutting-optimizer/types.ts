export type CuttingOptimizationStrategy = 'MIN_STOCK_BARS' | 'PRIORITIZE_REUSABLE_OFFCUTS'

export interface CutPieceInput {
  length: number
  pieceLabel: string
  cutAngleLeft?: number
  cutAngleRight?: number
}

export interface OptimizeOptions {
  /** Bề dày lưỡi cưa (mm). Mặc định DEFAULT_KERF_MM */
  kerfMm?: number
  /** Phần méo bỏ ở đầu cây (mm). Mặc định 0 */
  trimMm?: number
  /** Option 2: độ dài tối thiểu của khúc cất kho (mm). Option 1 bỏ qua giá trị này. Mặc định 0 */
  allowanceMm?: number
  /** Mặc định MIN_STOCK_BARS */
  strategy?: CuttingOptimizationStrategy
}

export interface CuttingCut {
  length: number
  pieceLabel: string
  cutAngleLeft: number
  cutAngleRight: number
  lossMm: number
}

export interface CuttingBar {
  barIndex: number
  stockLength: number
  trimMm: number
  kerfLossMm: number
  offcutMm: number
  waste: number
  /** true = khúc dư là PHÔI CẤT KHO (chỉ có ở Option 2, offcutMm >= allowanceMm). Option 1 luôn false */
  isReusableOffcut: boolean
  cuts: CuttingCut[]
}

export interface OptimizeResult {
  totalStockBars: number
  wastePercentage: number
  cuttingPatterns: CuttingBar[]
  /** true = chọn Option 2 nhưng không ra được phôi nào, đã trả kết quả Option 1 */
  fellBackToMinBars: boolean
  /** Thông báo cho chủ xưởng khi fellBackToMinBars = true, ngược lại null */
  notice: string | null
  /** Tổng chiều dài phôi cất kho (mm). Option 1 luôn 0 */
  reusableOffcutTotalMm: number
}

/** Nội bộ: 1 thanh đã cộng hao lưỡi cưa */
export interface Item {
  piece: CutPieceInput
  length: number
  lossMm: number
  /** Chiếm chỗ trên cây = length + lossMm (đã cộng hao lưỡi cưa) */
  size: number
  angleLeft: number
  angleRight: number
}
