/** Cổng vào duy nhất của module. Chỗ khác chỉ import từ 'common/utils/cutting-optimizer' */
export { optimizeCutting } from './optimize-cutting'
export { DEFAULT_KERF_MM, ANGLE_45_EXTRA_LOSS_MM } from './constants'
export type {
  CutPieceInput,
  OptimizeOptions,
  OptimizeResult,
  CuttingBar,
  CuttingCut,
  CuttingOptimizationStrategy,
} from './types'
