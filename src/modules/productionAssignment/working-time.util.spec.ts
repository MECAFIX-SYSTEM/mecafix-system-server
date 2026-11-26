import {
  addWorkingMinutes,
  nextWorkdayStart,
  snapToWork,
  workingMinutesBetween,
  workingSecondsBetween,
} from './working-time.util'

// Ca 08:00-17:00 giờ VN = 01:00Z-10:00Z (9 giờ / ngày)
const wh = { workDayStart: '08:00', workDayEnd: '17:00' }
const at = (iso: string) => new Date(iso)

describe('snapToWork', () => {
  it('trước ca: về giờ vào ca hôm nay', () => {
    expect(snapToWork(at('2026-12-07T00:00:00Z'), wh).toISOString()).toBe('2026-12-07T01:00:00.000Z')
  })
  it('trong ca: giữ nguyên', () => {
    expect(snapToWork(at('2026-12-07T03:00:00Z'), wh).toISOString()).toBe('2026-12-07T03:00:00.000Z')
  })
  it('đúng giờ hết ca: sang sáng mai', () => {
    expect(snapToWork(at('2026-12-07T10:00:00Z'), wh).toISOString()).toBe('2026-12-08T01:00:00.000Z')
  })
  it('sau ca: sang sáng mai', () => {
    expect(snapToWork(at('2026-12-07T12:00:00Z'), wh).toISOString()).toBe('2026-12-08T01:00:00.000Z')
  })
})

describe('addWorkingMinutes', () => {
  it('trong ca', () => {
    expect(addWorkingMinutes(at('2026-12-07T02:00:00Z'), 60, wh).toISOString()).toBe('2026-12-07T03:00:00.000Z')
  })
  it('kết thúc đúng giờ hết ca thì ở lại hôm nay', () => {
    expect(addWorkingMinutes(at('2026-12-07T02:00:00Z'), 480, wh).toISOString()).toBe('2026-12-07T10:00:00.000Z')
  })
  it('qua đêm', () => {
    expect(addWorkingMinutes(at('2026-12-07T01:00:00Z'), 600, wh).toISOString()).toBe('2026-12-08T02:00:00.000Z')
  })
  it('qua nhiều ngày (2 ngày làm đủ)', () => {
    expect(addWorkingMinutes(at('2026-12-07T01:00:00Z'), 1080, wh).toISOString()).toBe('2026-12-08T10:00:00.000Z')
  })
  it('bắt đầu sau ca: đẩy sang sáng mai rồi cộng', () => {
    expect(addWorkingMinutes(at('2026-12-07T12:00:00Z'), 60, wh).toISOString()).toBe('2026-12-08T02:00:00.000Z')
  })
  it('minutes = 0: chỉ snap', () => {
    expect(addWorkingMinutes(at('2026-12-07T12:00:00Z'), 0, wh).toISOString()).toBe('2026-12-08T01:00:00.000Z')
  })
})

describe('workingSecondsBetween / workingMinutesBetween', () => {
  it('trọn 1 ca', () => {
    expect(workingSecondsBetween(at('2026-12-07T01:00:00Z'), at('2026-12-07T10:00:00Z'), wh)).toBe(32400)
    expect(workingMinutesBetween(at('2026-12-07T01:00:00Z'), at('2026-12-07T10:00:00Z'), wh)).toBe(540)
  })
  it('qua đêm: chỉ tính giờ làm', () => {
    expect(workingSecondsBetween(at('2026-12-07T09:00:00Z'), at('2026-12-08T02:00:00Z'), wh)).toBe(7200)
  })
  it('chỉ nằm ngoài giờ làm: 0', () => {
    expect(workingSecondsBetween(at('2026-12-07T12:00:00Z'), at('2026-12-08T00:00:00Z'), wh)).toBe(0)
  })
  it('nhiều ngày', () => {
    expect(workingSecondsBetween(at('2026-12-07T01:00:00Z'), at('2026-12-09T10:00:00Z'), wh)).toBe(97200)
  })
  it('b <= a: 0', () => {
    expect(workingSecondsBetween(at('2026-12-07T05:00:00Z'), at('2026-12-07T05:00:00Z'), wh)).toBe(0)
    expect(workingSecondsBetween(at('2026-12-07T06:00:00Z'), at('2026-12-07T05:00:00Z'), wh)).toBe(0)
  })
})

describe('nextWorkdayStart', () => {
  it('giờ vào ca ngày mai (giờ VN)', () => {
    expect(nextWorkdayStart(at('2026-12-07T10:00:00Z'), wh).toISOString()).toBe('2026-12-08T01:00:00.000Z')
  })
})
