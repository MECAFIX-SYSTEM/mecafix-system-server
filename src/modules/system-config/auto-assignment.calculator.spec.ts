import { DEFAULT_AUTO_ASSIGNMENT_CONFIG as cfg } from './auto-assignment-config.defaults'
import {
  checkWorkingHours,
  computeTimeBudget,
  evaluateOrder,
  findSurveyorsForSlot,
  getScaleRule,
  isNearDeadline,
  isSurveyConflict,
  qcAvailableForSurvey,
} from './auto-assignment.calculator'

const at = (iso: string) => new Date(iso)

describe('Quy mô đơn', () => {
  it('chia đơn nhỏ / vừa / lớn theo số bộ cửa', () => {
    expect(getScaleRule(4, cfg).scale).toBe('SMALL')
    expect(getScaleRule(5, cfg).scale).toBe('MEDIUM')
    expect(getScaleRule(10, cfg).scale).toBe('MEDIUM')
    expect(getScaleRule(11, cfg)).toMatchObject({ scale: 'LARGE', minHours: 144 })
  })
})

describe('Quỹ thời gian 60/40', () => {
  it('hạn chót xưởng = xác nhận + 60% tổng quỹ', () => {
    const b = computeTimeBudget(
      { confirmedAt: at('2026-12-01T00:00:00Z'), handoverAt: at('2026-12-11T00:00:00Z') },
      cfg,
    )
    expect(b.totalHours).toBe(240)
    expect(b.manufacturingDeadline.toISOString()).toBe('2026-12-07T00:00:00.000Z')
    expect(b.manufacturingHours).toBe(144)
    expect(b.installationHours).toBe(96)
  })

  it('giờ lắp đặt đặc thù: bỏ qua tỷ lệ chia', () => {
    const b = computeTimeBudget(
      {
        confirmedAt: at('2026-12-01T00:00:00Z'),
        handoverAt: at('2026-12-11T00:00:00Z'),
        fixedInstallAt: at('2026-12-04T00:00:00Z'),
      },
      cfg,
    )
    expect(b.usedFixedInstall).toBe(true)
    expect(b.manufacturingDeadline.toISOString()).toBe('2026-12-04T00:00:00.000Z')
  })
})

describe('Đơn gấp', () => {
  it('đơn nhỏ thiếu giờ: gắn GẤP', () => {
    const r = evaluateOrder(
      { doorCount: 3, confirmedAt: at('2026-12-01T00:00:00Z'), handoverAt: at('2026-12-02T00:00:00Z') },
      cfg,
    )
    expect(r.isUrgent).toBe(true)
  })

  it('đơn đủ giờ: không gấp', () => {
    const r = evaluateOrder(
      { doorCount: 3, confirmedAt: at('2026-12-01T00:00:00Z'), handoverAt: at('2026-12-06T00:00:00Z') },
      cfg,
    )
    expect(r.isUrgent).toBe(false)
  })

  it('tổng đủ nhưng giờ lắp đặt đặc thù ép xưởng thiếu giờ: vẫn gấp', () => {
    const r = evaluateOrder(
      {
        doorCount: 3,
        confirmedAt: at('2026-12-01T00:00:00Z'),
        handoverAt: at('2026-12-10T00:00:00Z'),
        fixedInstallAt: at('2026-12-02T00:00:00Z'),
      },
      cfg,
    )
    expect(r.isUrgent).toBe(true)
  })
})

describe('Ca đo', () => {
  it('chạm biên 11:00 sau ca 08:00-11:00 là hợp lệ, 10:00 thì trùng', () => {
    expect(isSurveyConflict(at('2026-12-01T08:00:00Z'), at('2026-12-01T11:00:00Z'), cfg)).toBe(false)
    expect(isSurveyConflict(at('2026-12-01T08:00:00Z'), at('2026-12-01T10:00:00Z'), cfg)).toBe(true)
  })

  it('mọi thợ kín lịch: gợi ý mốc kết thúc sớm nhất', () => {
    const busy = new Map([
      ['a', [at('2026-12-01T08:00:00Z')]],
      ['b', [at('2026-12-01T09:00:00Z')]],
    ])
    const r = findSurveyorsForSlot(at('2026-12-01T10:00:00Z'), busy, cfg)
    expect(r.needsManualAssign).toBe(true)
    expect(r.suggestedAt?.toISOString()).toBe('2026-12-01T11:00:00.000Z')
  })

  it('còn thợ rảnh thì trả danh sách thợ rảnh', () => {
    const busy = new Map([
      ['a', [at('2026-12-01T08:00:00Z')]],
      ['b', [] as Date[]],
    ])
    expect(findSurveyorsForSlot(at('2026-12-01T10:00:00Z'), busy, cfg).availableSurveyorIds).toEqual(['b'])
  })
})

describe('QC, cảnh báo, giờ hành chính', () => {
  it('giữ lại 1 QC ở xưởng khi có dự án MANUFACTURING', () => {
    expect(qcAvailableForSurvey(3, 1, cfg)).toBe(2)
    expect(qcAvailableForSurvey(3, 0, cfg)).toBe(3)
  })

  it('sắp tới hạn khi còn dưới 25% quỹ giờ', () => {
    const task = { plannedStartAt: at('2026-12-01T00:00:00Z'), dueAt: at('2026-12-01T08:00:00Z') }
    expect(isNearDeadline(task, at('2026-12-01T05:00:00Z'), cfg)).toBe(false)
    expect(isNearDeadline(task, at('2026-12-01T07:00:00Z'), cfg)).toBe(true)
  })

  it('cảnh báo mềm ngoài 08:00-17:30 (giờ VN)', () => {
    expect(checkWorkingHours(at('2026-12-01T01:00:00Z'), cfg).outsideWorkingHours).toBe(false) // 08:00 VN
    expect(checkWorkingHours(at('2026-12-01T12:00:00Z'), cfg).outsideWorkingHours).toBe(true) // 19:00 VN
  })
  it('đúng giờ hết ca 17:30 VN (10:30Z) là ngoài giờ', () => {
    expect(checkWorkingHours(at('2026-12-01T10:30:00Z'), cfg).outsideWorkingHours).toBe(true)
    expect(checkWorkingHours(at('2026-12-01T10:29:00Z'), cfg).outsideWorkingHours).toBe(false)
  })
})
