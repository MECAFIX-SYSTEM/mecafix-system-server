/** Cổng vào duy nhất của module. Chỗ khác chỉ import từ 'common/utils/cutting-optimizer' */
export { optimizeCutting } from './optimize-cutting'
export { detectFallback, detectOption2Failure } from './detect-fallback'
export { DEFAULT_KERF_MM, ANGLE_45_EXTRA_LOSS_MM } from './constants'
export type {
  CutPieceInput,
  OptimizeOptions,
  OptimizeResult,
  Option2Failure,
  CuttingBar,
  CuttingCut,
  CuttingOptimizationStrategy,
} from './types'
