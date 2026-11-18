/**
 * Cả 2 chiến lược đều xếp ra CÙNG số cây ít nhất. Khác nhau duy nhất ở cách tính hao phí:
 *  - MIN_STOCK_BARS: mọi đoạn dư cuối cây đều tính là hao phí.
 *  - PRIORITIZE_REUSABLE_OFFCUTS: đoạn dư >= số dư mong muốn (allowanceMm) là phôi giữ lại, KHÔNG tính hao phí;
 *    đoạn dư < số dư mong muốn mới tính là hao phí.
 */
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
  /** Phần méo mặc định bỏ ở đầu mỗi cây (mm), dùng cho cây không có trong barTrims. Mặc định 0 */
  trimMm?: number
  /** Phần méo RIÊNG của từng cây: barTrims[0] là cây số 1, barTrims[1] là cây số 2... Cây không có thì dùng trimMm */
  barTrims?: number[]
  /** Số dư mong muốn (mm). Chỉ PRIORITIZE_REUSABLE_OFFCUTS dùng. Mặc định 0 */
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
  /** Phần méo của RIÊNG cây này */
  trimMm: number
  kerfLossMm: number
  offcutMm: number
  waste: number
  /** true = đoạn dư là PHÔI giữ lại (chỉ Option 2, offcutMm >= allowanceMm), không tính hao phí. Option 1 luôn false */
  isReusableOffcut: boolean
  cuts: CuttingCut[]
}

export interface OptimizeResult {
  totalStockBars: number
  /** Option 1: mọi đoạn dư / tổng chiều dài cây. Option 2: chỉ đoạn dư < số dư mong muốn */
  wastePercentage: number
  cuttingPatterns: CuttingBar[]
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
