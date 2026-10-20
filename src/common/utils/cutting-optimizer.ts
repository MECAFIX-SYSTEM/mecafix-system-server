/**
 * ============================================================================
 * cutting-optimizer.ts - THUẬT TOÁN TỐI ƯU CẮT NHÔM (QUY HOẠCH ĐỘNG)
 * ============================================================================
 * Bài toán: xưởng có nhiều thanh nhôm cần cắt (VD 2200mm, 1400mm...), nhưng nhôm
 * mua về là cây nguyên (VD 5800mm). Cần xếp các thanh vào cây sao cho dùng ÍT CÂY
 * NHẤT và HAO HỤT ÍT NHẤT. Đây là bài toán "cutting stock" 1 chiều.
 *
 * CÁC BƯỚC (hàm này lo từ bước 2 đến bước 5, bước 1 và 3 do service làm):
 *   1. [service] Gom toàn bộ chi tiết cắt của dự án.
 *   2. Cộng hao phí lưỡi cưa vào từng thanh. Mỗi thanh có 2 đầu cắt, hao phí của thanh = hao đầu trái + hao đầu phải:
 *        - Đầu cắt vuông góc (90°): hao = kerf = 3mm.
 *        - Đầu cắt góc 45°: hao = kerf + 1,2mm = 4,2mm.
 *      Ví dụ:
 *        - Khung bao đứng cửa đi (1 đầu 45°, 1 đầu 90°): 4,2 + 3 = 7,2mm.
 *        - Thanh có 2 đầu 45° (khung bao cửa sổ, ô fix, cánh, khung bao ngang cửa đi): 4,2 + 4,2 = 8,4mm.
 *   3. [service] Phân loại theo từng loại cây (khung bao, cánh...), mỗi loại gọi hàm này 1 lần.
 *   4. Tìm tổ hợp thanh lấp đầy 1 cây nhất (knapsack 0/1 bằng quy hoạch động), cắt xong
 *      bỏ các thanh đó đi, lặp cho đến hết thanh. KHÔNG sắp xếp.
 *   5. Cây bị méo: thợ nhập `trimMm` (số mm cắt bỏ ở đầu cây). Phần này bị TRỪ khỏi chiều
 *      dài khả dụng của mọi cây (VD cây 5800, cắt bỏ 50 thì chỉ còn xếp được 5750).
 *
 * Tại sao tách thành hàm thuần (không dính NestJS/Prisma)?
 *   - Dễ viết unit test: đưa mảng vào, nhận kết quả ra.
 *   - Sửa thuật toán không đụng DB và ngược lại.
 *
 * Giới hạn: đây là heuristic (mỗi cây tối ưu cục bộ). Kết quả rất tốt trong thực tế
 * nhưng không đảm bảo ít cây nhất toàn cục vì bài toán này là NP-hard.
 * ============================================================================
 */
import { BadRequestException } from '@nestjs/common'

/** Bề dày lưỡi cưa mặc định (mm) */
export const DEFAULT_KERF_MM = 3

/** Hao phí cộng thêm cho 1 đầu cắt vát 45° (mm): đầu 45° hao = kerf + 1,2 = 4,2mm */
export const MITER_EXTRA_MM = 1.2

/**
 * Đơn vị tính nội bộ = 0,1mm (UNIT = 10).
 * Quy hoạch động cần số NGUYÊN để làm chỉ số mảng, mà hao lưỡi cưa có số lẻ (4,2mm; 7,2mm; 8,4mm).
 * Đổi sang 0,1mm thì 4,2mm = 42 đơn vị, vẫn là số nguyên và không làm tròn mất độ chính xác.
 */
const UNIT = 10
/** Sai số số học dấu phẩy động (VD 2200 + 4,2 = 2204,2000000000004) */
const EPS = 1e-6
/** Làm tròn LÊN (an toàn: không bao giờ tính thanh ngắn hơn thực tế) */
const ceilUnits = (mm: number) => Math.ceil(mm * UNIT - EPS)
/** Làm tròn XUỐNG (an toàn: không bao giờ tính cây dài hơn thực tế) */
const floorUnits = (mm: number) => Math.floor(mm * UNIT + EPS)
/** Làm tròn 1 chữ số thập phân để hiển thị */
const round1 = (n: number) => Math.round(n * 10) / 10

/** Giới hạn số ô bảng quy hoạch động (n * sức chứa) để tránh tràn bộ nhớ */
const MAX_DP_CELLS = 150_000_000

/** 1 thanh nhôm cần cắt (đã bung quantity thành từng thanh riêng) */
export interface CutPieceInput {
  /** Chiều dài thanh cần cắt (mm), có thể lẻ */
  length: number
  /** Mã viết bút lông lên thanh, VD "D01-KBĐ" */
  pieceLabel: string
  /** Góc cắt đầu trái (độ). 90 = cắt vuông, 45 = cắt vát. Mặc định 90 */
  cutAngleLeft?: number
  /** Góc cắt đầu phải (độ). Mặc định 90 */
  cutAngleRight?: number
}

/** 1 thanh đã được xếp vào cây */
export interface CuttingCut {
  length: number
  pieceLabel: string
  cutAngleLeft: number
  cutAngleRight: number
  /** Hao phí lưỡi cưa của thanh này (mm) = hao đầu trái + hao đầu phải (đầu 90° = 3, đầu 45° = 4,2) */
  lossMm: number
}

/** 1 cây nhôm nguyên và các thanh cắt ra từ nó. Khớp với 1 phần tử của CutListPlan.cuttingPatterns */
export interface CuttingBar {
  /** Thứ tự cây, bắt đầu từ 1 */
  barIndex: number
  /** Chiều dài cây nguyên (mm) */
  stockLength: number
  /** Đầu cây bỏ đi vì méo (mm) */
  trimMm: number
  /** Tổng hao phí lưỡi cưa trên cây này (mm) */
  kerfLossMm: number
  /** Đoạn dư còn lại ở cuối cây sau khi cắt hết (mm), có thể tận dụng làm việc khác */
  offcutMm: number
  /** Tổng hao hụt = chiều dài cây - tổng chiều dài các thanh = trimMm + kerfLossMm + offcutMm */
  waste: number
  /** Các thanh cắt từ cây này, theo thứ tự trong dữ liệu đầu vào */
  cuts: CuttingCut[]
}

/** Kết quả tối ưu cho 1 loại cây nhôm. Khớp với các cột của bảng CutListPlan */
export interface CuttingResult {
  /** Tổng số cây nguyên cần xuất kho */
  totalStockBars: number
  /** % hao hụt trên tổng chiều dài các cây xuất kho (làm tròn 2 số lẻ) */
  wastePercentage: number
  /** Sơ đồ cắt từng cây */
  cuttingPatterns: CuttingBar[]
}

/** Tùy chọn mô phỏng thực tế khi cắt */
export interface CuttingOptions {
  /** Bề dày lưỡi cưa (mm). Mặc định 3 */
  kerfMm?: number
  /** Cây bị méo: số mm thợ cắt bỏ ở đầu cây. Trừ khỏi chiều dài khả dụng. Mặc định 0 */
  trimMm?: number
}

/**
 * Hao phí lưỡi cưa của 1 ĐẦU cắt theo góc.
 *   - Cắt vuông (90°): hao = kerf = 3mm.
 *   - Cắt vát (45°):   hao = kerf + 1,2 = 4,2mm.
 * Hao phí của cả thanh = hao đầu trái + hao đầu phải (xem optimizeCutting).
 */
export function cutLossMm(kerfMm: number, angleDeg: number): number {
  if (!(angleDeg > 0 && angleDeg <= 90)) {
    throw new BadRequestException(`Góc cắt ${angleDeg}° không hợp lệ (phải trong khoảng 1 đến 90 độ)`)
  }
  return round1(angleDeg === 90 ? kerfMm : kerfMm + MITER_EXTRA_MM)
}

/**
 * Chọn tập con các thanh để LẤP ĐẦY 1 cây nhất có thể (knapsack 0/1).
 *
 * Ý tưởng quy hoạch động:
 *   dp[c] = tổng trọng lượng lớn nhất có thể xếp vào sức chứa c (c từ 0 đến capacity)
 *   Xét lần lượt từng thanh i (trọng lượng w):
 *     dp[c] = max( dp[c],  dp[c - w] + w )   // không lấy thanh i  hoặc  lấy thanh i
 *   Duyệt c GIẢM DẦN để mỗi thanh chỉ được lấy tối đa 1 lần (0/1 knapsack).
 *
 * Truy vết: mảng `take` đánh dấu "ở thanh i, sức chứa c, có lấy thanh i không"
 * để sau khi tính xong có thể lần ngược ra đúng các thanh đã chọn.
 *
 * Độ phức tạp: O(n * capacity) thời gian và bộ nhớ (capacity tính theo đơn vị 0,1mm).
 *
 * @param weights   Trọng lượng từng thanh (đơn vị 0,1mm) = chiều dài + hao lưỡi cưa 2 đầu
 * @param capacity  Sức chứa của 1 cây (đơn vị 0,1mm) = chiều dài cây - đầu cây bỏ đi
 * @returns Chỉ số (index) các thanh được chọn, theo thứ tự xuất hiện trong mảng
 */
function pickBestSubset(weights: number[], capacity: number): number[] {
  const n = weights.length
  const width = capacity + 1

  // dp[c]: tổng lớn nhất xếp được vào sức chứa c. Khởi tạo 0 = chưa xếp gì
  const dp = new Int32Array(width)
  // take[i * width + c] = 1 nếu thanh i làm dp[c] tốt hơn (dùng để truy vết)
  const take = new Uint8Array(n * width)

  for (let i = 0; i < n; i++) {
    const w = weights[i]
    if (w > capacity) continue // thanh quá dài, bỏ qua (đã chặn từ trước, đây là phòng thủ)

    const row = i * width
    // Duyệt giảm dần: dp[c - w] vẫn là giá trị TRƯỚC khi xét thanh i, nên thanh i không bị dùng 2 lần
    for (let c = capacity; c >= w; c--) {
      const candidate = dp[c - w] + w
      if (candidate > dp[c]) {
        dp[c] = candidate
        take[row + c] = 1
      }
    }
  }

  // Truy vết ngược từ thanh cuối về thanh đầu để lấy ra các thanh đã chọn
  const picked: number[] = []
  let c = capacity
  for (let i = n - 1; i >= 0; i--) {
    if (take[i * width + c] === 1) {
      picked.push(i)
      c -= weights[i]
    }
  }
  return picked.reverse() // đảo lại để giữ thứ tự ban đầu (không sắp xếp theo độ dài)
}

/**
 * Tối ưu cắt cho 1 loại cây nhôm.
 *
 * @param pieces         Danh sách thanh cần cắt (mỗi thanh 1 phần tử, đã bung quantity)
 * @param stockLengthMm  Chiều dài cây nguyên (mm), VD 5800
 * @param options        Hao lưỡi cưa + đầu cây bỏ đi (cây méo)
 */
export function optimizeCutting(
  pieces: CutPieceInput[],
  stockLengthMm: number,
  options: CuttingOptions = {},
): CuttingResult {
  const kerf = options.kerfMm ?? DEFAULT_KERF_MM
  const trim = options.trimMm ?? 0

  // Bước 5: chiều dài khả dụng của 1 cây = chiều dài cây - phần méo đã cắt bỏ
  const usableMm = stockLengthMm - trim
  const capacity = floorUnits(usableMm)
  if (capacity <= 0) {
    throw new BadRequestException('Chiều dài cây nhôm phải lớn hơn phần đầu cây bỏ đi (trimMm)!')
  }

  // Bước 2: tính hao lưỡi cưa + trọng lượng cho từng thanh, đồng thời kiểm tra dữ liệu.
  // Báo lỗi sớm: thanh sai/quá dài thì không bao giờ cắt được, khỏi chạy mà ra kết quả sai
  let remaining = pieces.map((p) => {
    if (!Number.isFinite(p.length) || p.length <= 0) {
      throw new BadRequestException(`Chiều dài thanh '${p.pieceLabel}' không hợp lệ: ${p.length}`)
    }
    const angleLeft = p.cutAngleLeft ?? 90
    const angleRight = p.cutAngleRight ?? 90
    // Thanh có 2 đầu cắt: hao phí của thanh = hao đầu trái + hao đầu phải
    // (45°/45° = 8,4mm; 45°/90° = 7,2mm; 90°/90° = 6mm)
    const lossMm = round1(cutLossMm(kerf, angleLeft) + cutLossMm(kerf, angleRight))
    const weight = ceilUnits(p.length + lossMm)

    if (weight > capacity) {
      throw new BadRequestException(
        `Thanh '${p.pieceLabel}' dài ${p.length}mm (cộng hao lưỡi cưa ${lossMm}mm) vượt quá chiều dài cây khả dụng ${usableMm}mm!`,
      )
    }
    return { ...p, angleLeft, angleRight, lossMm, weight }
  })

  if (remaining.length * (capacity + 1) > MAX_DP_CELLS) {
    throw new BadRequestException('Quá nhiều thanh cho 1 loại cây, vui lòng chia nhỏ dự án!')
  }

  const bars: CuttingBar[] = []

  // Bước 4: mỗi vòng lặp = 1 cây nhôm. Chọn tổ hợp lấp đầy cây nhất rồi bỏ chúng khỏi danh sách
  while (remaining.length > 0) {
    const pickedIdx = pickBestSubset(
      remaining.map((p) => p.weight),
      capacity,
    )

    // Đã kiểm tra ở trên nên luôn chọn được ít nhất 1 thanh. Chặn thêm để tuyệt đối không lặp vô hạn
    if (pickedIdx.length === 0) {
      throw new BadRequestException('Không thể xếp các thanh còn lại vào cây nhôm!')
    }

    const pickedSet = new Set(pickedIdx)
    const cuts: CuttingCut[] = pickedIdx.map((i) => ({
      length: remaining[i].length,
      pieceLabel: remaining[i].pieceLabel,
      cutAngleLeft: remaining[i].angleLeft,
      cutAngleRight: remaining[i].angleRight,
      lossMm: remaining[i].lossMm,
    }))

    const usedLength = cuts.reduce((sum, cut) => sum + cut.length, 0)
    const kerfLossMm = cuts.reduce((sum, cut) => sum + cut.lossMm, 0)

    bars.push({
      barIndex: bars.length + 1,
      stockLength: stockLengthMm,
      trimMm: trim,
      kerfLossMm: round1(kerfLossMm),
      offcutMm: Math.max(0, round1(usableMm - usedLength - kerfLossMm)),
      waste: round1(stockLengthMm - usedLength),
      cuts,
    })

    // Bỏ các thanh vừa xếp, chuẩn bị cho cây kế tiếp
    remaining = remaining.filter((_, idx) => !pickedSet.has(idx))
  }

  // Thống kê: % hao hụt = tổng hao hụt / tổng chiều dài các cây xuất kho
  const totalStock = bars.length * stockLengthMm
  const totalWaste = bars.reduce((sum, bar) => sum + bar.waste, 0)
  const wastePercentage = totalStock === 0 ? 0 : Math.round((totalWaste / totalStock) * 10000) / 100

  return { totalStockBars: bars.length, wastePercentage, cuttingPatterns: bars }
}
