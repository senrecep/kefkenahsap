import { describe, expect, it } from 'vitest'

import { answerOf, EMPTY_FORM, factsBody, factsProblem, formFromDraft, moveItem, picksFromParam, PROJECT_DRAFT_KEY, readProjectDraft, writeProjectDraft } from './projectWizard'

const memory = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m }
}

describe('project wizard input in localStorage (PLAN §15.3, try/catch)', () => {
  it('round-trips the narration and the picked photos', () => {
    const s = memory()
    writeProjectDraft(s, { narration: "Beykoz'da deck", mediaIds: [4, 2] })
    expect(readProjectDraft(s)).toEqual({ narration: "Beykoz'da deck", mediaIds: [4, 2] })
  })

  it('an empty input removes the key; broken or blocked storage reads as empty and never throws', () => {
    const s = memory()
    writeProjectDraft(s, { narration: 'x', mediaIds: [] })
    writeProjectDraft(s, { narration: ' ', mediaIds: [] })
    expect(s.m.has(PROJECT_DRAFT_KEY)).toBe(false)
    s.setItem(PROJECT_DRAFT_KEY, '{oops')
    expect(readProjectDraft(s)).toEqual({ narration: '', mediaIds: [] })
    const blocked = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') }, removeItem: () => {} }
    expect(readProjectDraft(blocked)).toEqual({ narration: '', mediaIds: [] })
    expect(() => writeProjectDraft(blocked, { narration: 'x', mediaIds: [1] })).not.toThrow()
  })
})

describe('picksFromParam (?foto= from Fotoğraflar "Bu fotoğraflardan proje")', () => {
  it('reads unique positive ids in order, at most `max`', () => {
    expect(picksFromParam('5,3,5,x,0,-2,7', 24)).toEqual([5, 3, 7])
    expect(picksFromParam('1,2,3', 2)).toEqual([1, 2])
    expect(picksFromParam(undefined, 24)).toEqual([])
    expect(picksFromParam(['1', '2'], 24)).toEqual([])
  })
})

describe('answerOf (#301: "Evet" on a question fills the field with the suggested value)', () => {
  const woods = [{ id: 7, name: 'İroko' }, { id: 8, name: 'Çam' }]

  it('places, years and areas from the suggestion text the job wrote', () => {
    expect(answerOf('district', 'Beykoz', woods)).toEqual({ district: 'Beykoz' })
    expect(answerOf('year', '2020', woods)).toEqual({ year: '2020' })
    expect(answerOf('area', '40 m²', woods)).toEqual({ areaValue: '40', areaUnit: 'm2' })
    expect(answerOf('area', '12.5 metre', woods)).toEqual({ areaValue: '12.5', areaUnit: 'm' })
    expect(answerOf('area', '3 adet', woods)).toEqual({ areaValue: '3', areaUnit: 'piece' })
  })

  it('a wood only as an existing wood tag (Turkish case-insensitive); otherwise no "Evet"', () => {
    expect(answerOf('wood', 'iroko', woods)).toEqual({ wood: '7' })
    expect(answerOf('wood', 'meşe', woods)).toBeUndefined()
  })
})

describe('formFromDraft + factsBody (the künye form ↔ the save body)', () => {
  it('starts from what the job wrote', () => {
    expect(formFromDraft({ district: 'Beykoz', areaValue: 40, areaUnit: 'm2', woodSpecies: [7], city: null, year: null })).toEqual({
      ...EMPTY_FORM,
      district: 'Beykoz',
      areaValue: '40',
      areaUnit: 'm2',
      wood: '7',
    })
  })

  it('blank means empty (null), never a guess; a comma decimal is read; an area without a value drops its unit', () => {
    expect(factsBody({ ...EMPTY_FORM, district: ' Beykoz ', year: '2021', areaValue: '12,5', areaUnit: 'm2', wood: '7' })).toEqual({
      city: null,
      district: 'Beykoz',
      year: 2021,
      areaValue: 12.5,
      areaUnit: 'm2',
      woodSpecies: [7],
    })
    expect(factsBody({ ...EMPTY_FORM, areaUnit: 'm2' })).toEqual({ city: null, district: null, year: null, areaValue: null, areaUnit: null, woodSpecies: [] })
  })

  it('an area typed without a unit is sent as m² only if the person picked it; otherwise the server refuses it', () => {
    expect(factsBody({ ...EMPTY_FORM, areaValue: '40' })).toMatchObject({ areaValue: 40, areaUnit: null })
  })

  it('reads a Turkish thousands dot (1.200 = 1200, 1.200,5 = 1200.5) but keeps a decimal dot (12.5)', () => {
    expect(factsBody({ ...EMPTY_FORM, areaValue: '1.200', areaUnit: 'm2' }).areaValue).toBe(1200)
    expect(factsBody({ ...EMPTY_FORM, areaValue: '1.200,5', areaUnit: 'm2' }).areaValue).toBe(1200.5)
    expect(factsBody({ ...EMPTY_FORM, areaValue: '12.5', areaUnit: 'm' }).areaValue).toBe(12.5)
  })

  it('factsProblem: a year or an area that is not a number is refused on the client, never sent as an empty value', () => {
    expect(factsProblem({ ...EMPTY_FORM, year: '20a1' })).toBe('Yılı rakamla yazın.')
    expect(factsProblem({ ...EMPTY_FORM, areaValue: '40m', areaUnit: 'm2' })).toBe('Alanı rakamla yazın.')
    expect(factsProblem({ ...EMPTY_FORM, areaValue: '40', areaUnit: '' })).toBe('Alan için birim seçin (m², metre ya da adet).')
    expect(factsProblem({ ...EMPTY_FORM, year: ' 2021 ', areaValue: '1.200', areaUnit: 'm2' })).toBeUndefined()
    expect(factsProblem(EMPTY_FORM)).toBeUndefined()
  })
})

describe('moveItem (↑/↓ ordering, no drag)', () => {
  it('swaps with the neighbour and ignores moves past the ends', () => {
    expect(moveItem([1, 2, 3], 2, -1)).toEqual([1, 3, 2])
    expect(moveItem([1, 2, 3], 0, 1)).toEqual([2, 1, 3])
    expect(moveItem([1, 2, 3], 0, -1)).toEqual([1, 2, 3])
    expect(moveItem([1, 2, 3], 2, 1)).toEqual([1, 2, 3])
  })
})
