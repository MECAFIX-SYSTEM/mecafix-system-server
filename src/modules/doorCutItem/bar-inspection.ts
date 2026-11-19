/**
 * bar-inspection.ts - KIỂM TRA / QC TỪNG CÂY NHÔM (không đổi DB)
 *
 * Dữ liệu từng cây lưu dạng JSON trong cột ProjectProfileTrim.note, có tiền tố MARK.
 * Các cột cũ (isInspected, qcStatus, trimMm...) được ghi lại thành giá trị TỔNG HỢP của cả loại cây
 * để mọi chỗ khác đang đọc các cột này vẫn chạy đúng.
 * Dòng cũ (note không có MARK) = dữ liệu kiểm tra theo cả loại: coi mọi cây có cùng số méo / trạng thái.
 */
import { QcItemStatus } from '@prisma/client'

const MARK = '@@BARS:v1@@'

export interface BarInspection {
  /** Cây số mấy của loại này (bắt đầu từ 1) */
  barIndex: number
  trimMm: number
  note: string | null
  /** ISO. null = thợ cắt chưa kiểm tra cây này */
  inspectedAt: string | null
  qcStatus: QcItemStatus
  qcFailReason: string | null
  qcCheckedAt: string | null
  qcCheckedById: string | null
}

export interface BarInspectionView extends BarInspection {
  isInspected: boolean
  /** Thợ cắt đã kiểm lại sau lần QC trước nên cần QC lại */
  needsReQc: boolean
}

export interface TrimRowLike {
  trimMm: unknown
  note: string | null
  isInspected: boolean
  inspectedAt: Date | null
  qcStatus: QcItemStatus
  qcFailReason: string | null
  qcCheckedAt: Date | null
  qcCheckedById: string | null
}

interface StoredBar {
  i: number
  t: number
  n?: string | null
  a?: string | null
  q?: QcItemStatus
  r?: string | null
  c?: string | null
  u?: string | null
}

export const isBlobNote = (note: string | null | undefined): note is string =>
  typeof note === 'string' && note.startsWith(MARK)

/** Dòng DB cũ (kiểm tra theo cả loại), chưa có dữ liệu từng cây */
export const isLegacyRow = (row?: TrimRowLike | null): boolean => !!row && !isBlobNote(row.note)

export const isBarInspected = (bar: BarInspection): boolean => bar.inspectedAt !== null

export const emptyBar = (barIndex: number): BarInspection => ({
  barIndex,
  trimMm: 0,
  note: null,
  inspectedAt: null,
  qcStatus: QcItemStatus.PENDING,
  qcFailReason: null,
  qcCheckedAt: null,
  qcCheckedById: null,
})

const isBlank = (bar: BarInspection): boolean =>
  bar.inspectedAt === null &&
  bar.trimMm === 0 &&
  bar.note === null &&
  bar.qcStatus === QcItemStatus.PENDING &&
  bar.qcCheckedAt === null &&
  bar.qcFailReason === null

function parseStored(note: string): StoredBar[] {
  try {
    const value: unknown = JSON.parse(note.slice(MARK.length))
    return Array.isArray(value) ? (value as StoredBar[]) : []
  } catch {
    return []
  }
}

const fromStored = (s: StoredBar): BarInspection => ({
  barIndex: s.i,
  trimMm: Number(s.t) || 0,
  note: s.n ?? null,
  inspectedAt: s.a ?? null,
  qcStatus: s.q ?? QcItemStatus.PENDING,
  qcFailReason: s.r ?? null,
  qcCheckedAt: s.c ?? null,
  qcCheckedById: s.u ?? null,
})

const toStored = (b: BarInspection): StoredBar => ({
  i: b.barIndex,
  t: b.trimMm,
  n: b.note,
  a: b.inspectedAt,
  q: b.qcStatus,
  r: b.qcFailReason,
  c: b.qcCheckedAt,
  u: b.qcCheckedById,
})

/** Dòng cũ: mọi cây dùng chung số méo / trạng thái của cả loại */
function legacyBar(row: TrimRowLike, barIndex: number): BarInspection {
  if (!row.isInspected) return { ...emptyBar(barIndex), note: row.note }
  const reinspected = !!row.qcCheckedAt && !!row.inspectedAt && row.inspectedAt > row.qcCheckedAt
  return {
    barIndex,
    trimMm: Number(row.trimMm) || 0,
    note: row.note,
    inspectedAt: (row.inspectedAt ?? new Date(0)).toISOString(),
    qcStatus: reinspected ? QcItemStatus.PENDING : row.qcStatus,
    qcFailReason: row.qcFailReason,
    qcCheckedAt: row.qcCheckedAt ? row.qcCheckedAt.toISOString() : null,
    qcCheckedById: row.qcCheckedById,
  }
}

/** Chỉ số cây lớn nhất đang có dữ liệu trong dòng (0 nếu dòng cũ / chưa có) */
export function maxStoredIndex(row?: TrimRowLike | null): number {
  if (!row || !isBlobNote(row.note)) return 0
  return parseStored(row.note).reduce((max, s) => Math.max(max, Number(s.i) || 0), 0)
}

/**
 * Trạng thái các cây 1..required của 1 loại cây.
 * keepStored = true: lấy thêm cả các cây đã lưu vượt quá `required` (dùng khi ghi để không mất dữ liệu).
 */
export function readBars(row: TrimRowLike | null | undefined, required: number, keepStored = false): BarInspection[] {
  const count = keepStored ? Math.max(required, maxStoredIndex(row)) : required
  const stored =
    row && isBlobNote(row.note)
      ? new Map<number, BarInspection>(parseStored(row.note).map((s) => [Number(s.i), fromStored(s)]))
      : null
  return Array.from({ length: count }, (_, k): BarInspection => {
    const index = k + 1
    if (!row) return emptyBar(index)
    if (!stored) return legacyBar(row, index)
    return stored.get(index) ?? emptyBar(index)
  })
}

/** Chuỗi ghi vào cột note */
export const encodeBars = (bars: BarInspection[]): string =>
  MARK + JSON.stringify(bars.filter((b) => !isBlank(b)).map(toStored))

const latest = (values: (string | null)[]): string | null => {
  const sorted = values.filter((v): v is string => !!v).sort()
  return sorted.length > 0 ? sorted[sorted.length - 1] : null
}

/** Giá trị tổng hợp của cả loại, ghi vào các cột cũ của ProjectProfileTrim */
export function aggregateBars(bars: BarInspection[]) {
  const inspected = bars.filter(isBarInspected)
  const allInspected = bars.length > 0 && inspected.length === bars.length
  const rejected = inspected.find((b) => b.qcStatus === QcItemStatus.REJECTED)
  const qcStatus = rejected
    ? QcItemStatus.REJECTED
    : allInspected && bars.every((b) => b.qcStatus === QcItemStatus.PASSED)
      ? QcItemStatus.PASSED
      : QcItemStatus.PENDING
  // Cây được QC gần nhất (qcCheckedAt là chuỗi ISO nên so sánh chuỗi được). Bằng nhau thì lấy cây đứng sau
  let lastChecked: BarInspection | undefined
  let lastCheckedAt = ''
  for (const bar of bars) {
    const at = bar.qcCheckedAt
    if (at && at >= lastCheckedAt) {
      lastCheckedAt = at
      lastChecked = bar
    }
  }
  const inspectedAt = latest(inspected.map((b) => b.inspectedAt))
  const qcCheckedAt = latest(bars.map((b) => b.qcCheckedAt))
  return {
    trimMm: Math.max(0, ...bars.map((b) => b.trimMm)),
    isInspected: allInspected,
    inspectedAt: inspectedAt ? new Date(inspectedAt) : null,
    qcStatus,
    qcFailReason: rejected?.qcFailReason ?? null,
    qcCheckedAt: qcCheckedAt ? new Date(qcCheckedAt) : null,
    qcCheckedById: lastChecked?.qcCheckedById ?? null,
  }
}

export const toBarView = (bar: BarInspection): BarInspectionView => ({
  ...bar,
  isInspected: isBarInspected(bar),
  needsReQc: !!bar.qcCheckedAt && isBarInspected(bar) && bar.qcStatus === QcItemStatus.PENDING,
})

/** Ghi chú gộp của cả loại để hiển thị (ghi chú chi tiết nằm trong bars[].note) */
export function summarizeNotes(bars: BarInspection[]): string | null {
  const withNote = bars.filter((b) => b.note)
  if (withNote.length === 0) return null
  const distinct = new Set(withNote.map((b) => b.note))
  if (distinct.size === 1 && withNote.length === bars.length) return withNote[0].note
  return withNote.map((b) => `Cây ${b.barIndex}: ${b.note}`).join('; ')
}
