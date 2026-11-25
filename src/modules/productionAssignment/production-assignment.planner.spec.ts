import { TaskStatus } from '@prisma/client'
import {
  buildFrameSlots,
  pickLeastBusy,
  getFrameDayWindow,
  isStaleUnstartedTask,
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

describe('getFrameDayWindow (ca hôm nay, giờ VN 08:00-17:30 = 01:00Z-10:30Z)', () => {
  const far = at('2026-12-20T00:00:00Z')

  it('đang trong ca: từ bây giờ đến hết ca', () => {
    const w = getFrameDayWindow(at('2026-12-05T02:00:00Z'), at('2026-12-05T02:00:00Z'), far, '08:00', '17:30')
    expect(w?.start.toISOString()).toBe('2026-12-05T02:00:00.000Z')
    expect(w?.end.toISOString()).toBe('2026-12-05T10:30:00.000Z')
  })

  it('trước giờ vào ca: bắt đầu từ giờ vào ca', () => {
    const w = getFrameDayWindow(at('2026-12-04T20:00:00Z'), at('2026-12-04T20:00:00Z'), far, '08:00', '17:30')
    expect(w?.start.toISOString()).toBe('2026-12-05T01:00:00.000Z')
  })

  it('hết ca thì không còn khung giờ', () => {
    const now = at('2026-12-05T12:00:00Z') // 19:00 VN
    expect(getFrameDayWindow(now, now, far, '08:00', '17:30')).toBeNull()
  })

  it('chưa tới giờ lắp khung (thợ cắt xong ngày mai) thì không còn khung giờ hôm nay', () => {
    const now = at('2026-12-05T02:00:00Z')
    expect(getFrameDayWindow(now, at('2026-12-06T02:00:00Z'), far, '08:00', '17:30')).toBeNull()
  })

  it('hạn chót sớm hơn hết ca thì lấy hạn chót', () => {
    const now = at('2026-12-05T02:00:00Z')
    const w = getFrameDayWindow(now, now, at('2026-12-05T06:00:00Z'), '08:00', '17:30')
    expect(w?.end.toISOString()).toBe('2026-12-05T06:00:00.000Z')
  })
})

describe('isStaleUnstartedTask', () => {
  const now = at('2026-12-06T02:00:00Z') // 09:00 VN ngày 06/12
  it('việc chưa bắt đầu có hạn từ ngày trước thì xếp lại', () => {
    expect(
      isStaleUnstartedTask({ status: TaskStatus.TODO, startedAt: null, dueAt: at('2026-12-05T10:30:00Z') }, now),
    ).toBe(true)
  })
  it('việc của hôm nay thì giữ', () => {
    expect(
      isStaleUnstartedTask({ status: TaskStatus.TODO, startedAt: null, dueAt: at('2026-12-06T10:30:00Z') }, now),
    ).toBe(false)
  })
  it('việc đã bắt đầu hoặc đang làm thì giữ nguyên với thợ đó', () => {
    expect(
      isStaleUnstartedTask(
        { status: TaskStatus.IN_PROGRESS, startedAt: at('2026-12-05T03:00:00Z'), dueAt: at('2026-12-05T10:30:00Z') },
        now,
      ),
    ).toBe(false)
  })
})
