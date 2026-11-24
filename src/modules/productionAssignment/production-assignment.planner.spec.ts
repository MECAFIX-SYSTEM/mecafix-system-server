import {
  buildFrameSlots,
  pickLeastBusy,
  planFrameAssignments,
  splitManufacturingWindow,
  WorkerCandidate,
} from './production-assignment.planner'

const at = (iso: string) => new Date(iso)
const worker = (id: string, load: number, busy: [string, string][] = []): WorkerCandidate => ({
  id,
  fullName: id,
  load,
  busy: busy.map(([s, e]) => ({ start: at(s), end: at(e) })),
})

describe('splitManufacturingWindow', () => {
  it('chia 40% cắt / 60% lắp khung, kết thúc đúng hạn chót', () => {
    const p = splitManufacturingWindow(at('2026-12-01T00:00:00Z'), at('2026-12-11T00:00:00Z'))
    expect(p.cuttingEnd.toISOString()).toBe('2026-12-05T00:00:00.000Z')
    expect(p.frameEnd.toISOString()).toBe('2026-12-11T00:00:00.000Z')
  })

  it('quỹ giờ quá ngắn thì báo lỗi', () => {
    expect(() => splitManufacturingWindow(at('2026-12-01T00:00:00Z'), at('2026-12-01T00:01:00Z'))).toThrow()
  })
})

describe('buildFrameSlots', () => {
  it('chia đều và nối tiếp, không vượt hạn chót', () => {
    const slots = buildFrameSlots(at('2026-12-05T00:00:00Z'), at('2026-12-05T03:00:00Z'), [
      { id: 'a', code: 'D1' },
      { id: 'b', code: 'D2' },
      { id: 'c', code: 'D3' },
    ])
    expect(slots?.map((s) => s.minutes)).toEqual([60, 60, 60])
    expect(slots?.[2].end.toISOString()).toBe('2026-12-05T03:00:00.000Z')
  })

  it('ít hơn 1 phút / bộ thì trả null', () => {
    expect(
      buildFrameSlots(at('2026-12-05T00:00:00Z'), at('2026-12-05T00:01:00Z'), [
        { id: 'a', code: 'D1' },
        { id: 'b', code: 'D2' },
      ]),
    ).toBeNull()
  })
})

describe('chọn thợ', () => {
  it('chọn thợ rảnh ít việc nhất, bỏ qua thợ trùng giờ', () => {
    const c = [worker('a', 1, [['2026-12-01T00:00:00Z', '2026-12-01T10:00:00Z']]), worker('b', 3), worker('c', 2)]
    expect(pickLeastBusy(c, at('2026-12-01T05:00:00Z'), at('2026-12-01T06:00:00Z'))?.id).toBe('c')
  })

  it('chạm biên không tính là trùng', () => {
    const c = [worker('a', 1, [['2026-12-01T00:00:00Z', '2026-12-01T05:00:00Z']])]
    expect(pickLeastBusy(c, at('2026-12-01T05:00:00Z'), at('2026-12-01T06:00:00Z'))?.id).toBe('a')
  })
})

describe('planFrameAssignments', () => {
  const slots = buildFrameSlots(at('2026-12-05T00:00:00Z'), at('2026-12-05T02:00:00Z'), [
    { id: 'd1', code: 'D1' },
    { id: 'd2', code: 'D2' },
  ])

  it('SINGLE: 1 thợ rảnh cả chặng nhận hết', () => {
    const r = planFrameAssignments([worker('a', 5), worker('b', 1)], slots)
    expect(r.mode).toBe('SINGLE')
    expect(r.assignments.every((x) => x.workerId === 'b')).toBe(true)
  })

  it('SPLIT: không ai rảnh trọn chặng thì chia từng bộ', () => {
    const a = worker('a', 1, [['2026-12-05T01:00:00Z', '2026-12-05T02:00:00Z']])
    const b = worker('b', 1, [['2026-12-05T00:00:00Z', '2026-12-05T01:00:00Z']])
    const r = planFrameAssignments([a, b], slots)
    expect(r.mode).toBe('SPLIT')
    expect(r.assignments.map((x) => x.workerId)).toEqual(['a', 'b'])
  })

  it('không ai rảnh: bộ cửa vào danh sách chưa giao', () => {
    const a = worker('a', 1, [['2026-12-05T00:00:00Z', '2026-12-05T02:00:00Z']])
    const r = planFrameAssignments([a], slots)
    expect(r.unassigned).toHaveLength(2)
  })
})
