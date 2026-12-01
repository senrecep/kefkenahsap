import { describe, expect, it } from 'vitest'
import { Result } from 'tsentials/result'
import { createFakeDateTimeProvider } from 'tsentials/time'

import { alertKey, checkBudget, dueAlerts, monthStart } from './budget'

describe('AI budget', () => {
  it('month starts at 00:00 UTC on the 1st', () => {
    const clock = createFakeDateTimeProvider(new Date('2026-10-14T05:00:00Z'))
    expect(monthStart(clock).toISOString()).toBe('2026-10-01T00:00:00.000Z')
  })
  it('allows spending below the limit and blocks at/over it', () => {
    expect(Result.isSuccess(checkBudget(4.99, 5))).toBe(true)
    const r = checkBudget(5, 5)
    expect(Result.isFailure(r) && r.errors[0]?.code).toBe('AI.BudgetExceeded')
  })
  it('a call whose worst-case cost does not fit what is left is refused up front', () => {
    expect(Result.isSuccess(checkBudget(4, 5, 1))).toBe(true)
    const r = checkBudget(4, 5, 1.01)
    expect(Result.isFailure(r) && r.errors[0]?.code).toBe('AI.BudgetInsufficient')
  })
  it('no limit configured means no cap', () => {
    expect(Result.isSuccess(checkBudget(1000, null))).toBe(true)
  })
  it('alert thresholds: 80 from 80% of the budget, 100 at the budget or when a call was refused for it from 95% (#271)', () => {
    expect(dueAlerts(19.75, 25)).toEqual([])
    expect(dueAlerts(20, 25)).toEqual([80])
    expect(dueAlerts(20.25, 25)).toEqual([80])
    expect(dueAlerts(25, 25)).toEqual([80, 100])
    // A refusal at 97%: the AI has stopped, so the owner hears it now.
    expect(dueAlerts(24.25, 25, true)).toEqual([80, 100])
    expect(dueAlerts(23.75, 25, true)).toEqual([80, 100])
    // A big worst-case estimate refused at 82–94 %: cheaper calls still run, so the budget is not "full" yet.
    expect(dueAlerts(20.5, 25, true)).toEqual([80])
    expect(dueAlerts(23.5, 25, true)).toEqual([80])
    // One oversized call refused at 20 %: the budget is not full.
    expect(dueAlerts(5, 25, true)).toEqual([])
    expect(dueAlerts(1000, null, true)).toEqual([])
  })
  it('an alert is recorded once per UTC month, threshold and budget (a changed budget re-arms it)', () => {
    const clock = createFakeDateTimeProvider(new Date('2026-11-30T23:30:00Z'))
    expect(alertKey(clock, 80, 25)).toBe('2026-11:80:25')
    expect(alertKey(clock, 80, 50)).toBe('2026-11:80:50')
    clock.setTime(new Date('2027-01-01T00:00:00Z'))
    expect(alertKey(clock, 100, 12.5)).toBe('2027-01:100:12.5')
  })
})
