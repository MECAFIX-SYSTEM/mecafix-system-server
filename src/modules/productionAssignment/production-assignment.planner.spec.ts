import { TaskStatus } from '@prisma/client'
import { DEFAULT_AUTO_ASSIGNMENT_CONFIG as cfg } from '../system-config/auto-assignment-config.defaults'
import {
  buildFrameSlots,
  getAssignWindow,
  isStaleUnstartedTask,
  pickLeastBusy,
  planFrameAssignments,
  scheduleEarliest,
  splitProductionMinutes,
  WorkerCandidate,
} from './production-assignment.planner'

const at = (iso: string) => new Date(iso)
const worker = (id: string, load: number, busy: [string, string][] = []): WorkerCandidate => ({
  id,
  fullName: id,
  load,
  busy: busy.map(([s, e]) => ({ start: at(s), end: at(e) })),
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

  it('SINGLE: 1 thợ rảnh cả khung nhận hết', () => {
    const r = planFrameAssignments([worker('a', 5), worker('b', 1)], slots)
    expect(r.mode).toBe('SINGLE')
    expect(r.assignments.every((x) => x.workerId === 'b')).toBe(true)
  })

  it('SPLIT: không ai rảnh trọn khung thì chia từng bộ', () => {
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

describe('getAssignWindow (ca 08:00-17:30 giờ VN = 01:00Z-10:30Z)', () => {
  const far = at('2026-12-20T00:00:00Z')

  it('đang trong ca: bắt đầu ngay, kết thúc đúng hạn chót', () => {
    const w = getAssignWindow(at('2026-12-05T02:00:00Z'), far, '08:00', '17:30')
    expect(w?.start.toISOString()).toBe('2026-12-05T02:00:00.000Z')
    expect(w?.end.toISOString()).toBe(far.toISOString())
  })

  it('trước giờ vào ca: bắt đầu từ giờ vào ca', () => {
    const w = getAssignWindow(at('2026-12-04T20:00:00Z'), far, '08:00', '17:30')
    expect(w?.start.toISOString()).toBe('2026-12-05T01:00:00.000Z')
  })

  it('sau giờ hết ca: bắt đầu từ giờ vào ca ngày mai', () => {
    const w = getAssignWindow(at('2026-12-05T12:00:00Z'), far, '08:00', '17:30')
    expect(w?.start.toISOString()).toBe('2026-12-06T01:00:00.000Z')
  })

  it('ca kế tiếp quá sát hạn chót thì bắt đầu ngay', () => {
    const now = at('2026-12-05T12:00:00Z')
    const w = getAssignWindow(now, at('2026-12-05T20:00:00Z'), '08:00', '17:30')
    expect(w?.start.toISOString()).toBe(now.toISOString())
  })

  it('hạn chót dưới 2 phút thì trả null', () => {
    const now = at('2026-12-05T02:00:00Z')
    expect(getAssignWindow(now, at('2026-12-05T02:01:00Z'), '08:00', '17:30')).toBeNull()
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

describe('splitProductionMinutes', () => {
  it('đơn nhỏ 3 bộ: 48h x 60% = 1728 phút, cắt 40%, lắp khung chia theo bộ', () => {
    const r = splitProductionMinutes(3, cfg)
    expect(r.totalMinutes).toBe(1728)
    expect(r.cutMinutes).toBe(691)
    expect(r.frameTotalMinutes).toBe(1037)
    expect(r.perDoorMinutes).toBe(346)
  })

  it('quá nhiều bộ: mỗi bộ tối thiểu 15 phút', () => {
    expect(splitProductionMinutes(1000, cfg).perDoorMinutes).toBe(15)
  })

  it('có khung giờ thật: chia 40/60 theo phút làm việc thật, không dùng định mức', () => {
    const r = splitProductionMinutes(1, cfg, 144)
    expect(r.totalMinutes).toBe(144)
    expect(r.cutMinutes).toBe(58)
    expect(r.perDoorMinutes).toBe(86)
  })
})

describe('scheduleEarliest (ca 08:00-17:00 giờ VN = 01:00Z-10:00Z)', () => {
  const wh = { workDayStart: '08:00', workDayEnd: '17:00' }
  const from = at('2026-12-07T02:00:00Z')
  const ceiling = at('2026-12-07T10:00:00Z')

  it('1 thợ, 2 việc: nối tiếp, không chồng giờ', () => {
    const r = scheduleEarliest(
      [worker('a', 0)],
      [
        { id: 'd1', code: 'D1', minutes: 60 },
        { id: 'd2', code: 'D2', minutes: 60 },
      ],
      from,
      ceiling,
      wh,
    )
    expect(r.assignments[0].end.toISOString()).toBe('2026-12-07T03:00:00.000Z')
    expect(r.assignments[1].start.toISOString()).toBe('2026-12-07T03:00:00.000Z')
    expect(r.assignments[1].end.toISOString()).toBe('2026-12-07T04:00:00.000Z')
  })

  it('chọn thợ xong sớm nhất', () => {
    const a = worker('a', 0, [['2026-12-07T02:00:00Z', '2026-12-07T06:00:00Z']])
    const r = scheduleEarliest([a, worker('b', 5)], [{ id: 'd1', code: 'D1', minutes: 60 }], from, ceiling, wh)
    expect(r.assignments[0].workerId).toBe('b')
  })

  it('vượt hạn chót: vào unassigned kèm suggestedAt', () => {
    const a = worker('a', 0, [['2026-12-07T02:00:00Z', '2026-12-07T10:00:00Z']])
    const r = scheduleEarliest([a], [{ id: 'd1', code: 'D1', minutes: 60 }], from, ceiling, wh)
    expect(r.assignments).toHaveLength(0)
    expect(r.unassigned[0].suggestedAt?.toISOString()).toBe('2026-12-08T01:00:00.000Z')
  })

  it('việc vắt qua hết ca thì kết thúc sáng hôm sau', () => {
    const r = scheduleEarliest(
      [worker('a', 0)],
      [{ id: 'd1', code: 'D1', minutes: 120 }],
      at('2026-12-07T09:00:00Z'),
      null,
      wh,
    )
    expect(r.assignments[0].end.toISOString()).toBe('2026-12-08T02:00:00.000Z')
  })
})
