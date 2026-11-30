import { describe, expect, it } from 'vitest'

import { costText, DRAFT_KEY, progressShare, readDraft, shownOnly, showCost, writeDraft } from './wizard'

const memory = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m }
}
const throwing = {
  getItem: () => {
    throw new Error('blocked')
  },
  setItem: () => {
    throw new Error('blocked')
  },
  removeItem: () => {
    throw new Error('blocked')
  },
}

describe('wizard input draft (localStorage)', () => {
  it('round-trips topic, notes and photo ids', () => {
    const s = memory()
    writeDraft(s, { topic: 'Deck', notes: 'Yılda bir', mediaIds: [3, 4] })
    expect(readDraft(s)).toEqual({ topic: 'Deck', notes: 'Yılda bir', mediaIds: [3, 4] })
  })
  it('an empty draft removes the key', () => {
    const s = memory()
    writeDraft(s, { topic: 'Deck', notes: '', mediaIds: [] })
    writeDraft(s, { topic: '', notes: '', mediaIds: [] })
    expect(s.m.has(DRAFT_KEY)).toBe(false)
  })
  it('blocked storage, a missing key and junk all read as an empty draft and never throw', () => {
    const empty = { topic: '', notes: '', mediaIds: [] }
    expect(readDraft(throwing)).toEqual(empty)
    expect(() => writeDraft(throwing, { topic: 'x', notes: '', mediaIds: [] })).not.toThrow()
    expect(readDraft(memory())).toEqual(empty)
    const s = memory()
    s.setItem(DRAFT_KEY, '{nope')
    expect(readDraft(s)).toEqual(empty)
    s.setItem(DRAFT_KEY, JSON.stringify({ topic: 5, notes: ['a'], mediaIds: ['x', 2, -1] }))
    expect(readDraft(s)).toEqual({ topic: '', notes: '', mediaIds: [2] })
  })
})

describe('shownOnly', () => {
  it('drops saved photo ids that are not on the screen any more, keeping the order', () => {
    expect(shownOnly({ topic: 'Deck', notes: 'n', mediaIds: [9, 3, 4] }, [{ id: 4 }, { id: 3 }])).toEqual({ topic: 'Deck', notes: 'n', mediaIds: [3, 4] })
    expect(shownOnly({ topic: '', notes: '', mediaIds: [1] }, []).mediaIds).toEqual([])
  })
})

describe('progressShare', () => {
  it('grows with elapsed time and never reaches the end while waiting', () => {
    expect(progressShare(0)).toBe(0)
    expect(progressShare(30_000)).toBeCloseTo(0.5)
    expect(progressShare(60_000)).toBe(0.9)
    expect(progressShare(10 * 60_000)).toBe(0.9)
    expect(progressShare(-5)).toBe(0)
  })
})

describe('cost line (PLAN §15.3: the editor sees cost only above 80% of the budget)', () => {
  it('the admin always, the editor only from 80%', () => {
    expect(showCost('admin', 10)).toBe(true)
    expect(showCost('admin', null)).toBe(true)
    expect(showCost('editor', 79.9)).toBe(false)
    expect(showCost('editor', 80)).toBe(true)
    expect(showCost('editor', null)).toBe(false)
  })
  it('in Turkish digits, dollars with two to four decimals', () => {
    expect(costText(0.0123)).toBe('Bu yazının yapay zekâ maliyeti: 0,0123 $')
    expect(costText(1.5)).toBe('Bu yazının yapay zekâ maliyeti: 1,50 $')
    expect(costText(null)).toBeNull()
  })
})
