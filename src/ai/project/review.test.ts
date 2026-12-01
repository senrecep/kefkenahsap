import { describe, expect, it } from 'vitest'

import { parseProjectSave } from './review'

// The draft's gallery as the job wrote it (picked order).
const draft = { gallery: [11, 12, 13, 14] }
const ok = (body: unknown) => {
  const r = parseProjectSave(body, draft)
  if (!r.ok) throw new Error(r.errors[0]!.description)
  return r.value
}
const code = (body: unknown) => {
  const r = parseProjectSave(body, draft)
  return r.ok ? null : r.errors[0]!.code
}

describe('parseProjectSave (#301: "Taslağı kaydet" body for a project run)', () => {
  it('keeps the confirmed künye, the new order, the cover and the tags; a skipped field is written empty', () => {
    expect(
      ok({
        facts: { city: null, district: ' Beykoz ', year: null, areaValue: 40, areaUnit: 'm2', woodSpecies: [7] },
        gallery: [13, 11, 12, 14],
        cover: 12,
        tags: [3, 5],
      }),
    ).toEqual({
      city: null,
      district: 'Beykoz',
      year: null,
      areaValue: 40,
      areaUnit: 'm2',
      woodSpecies: [7],
      gallery: [13, 11, 12, 14],
      cover: 12,
      tags: [3, 5],
    })
  })

  it('a blank text and a missing field are both empty (no claim when unknown)', () => {
    const v = ok({ facts: { city: '   ' }, gallery: [11], cover: null, tags: [] })
    expect(v).toMatchObject({ city: null, district: null, year: null, areaValue: null, areaUnit: null, woodSpecies: [] })
  })

  it('a photo may be left out of the gallery, but none outside the draft may come in', () => {
    expect(ok({ facts: {}, gallery: [14, 11], cover: 14, tags: [] }).gallery).toEqual([14, 11])
    expect(code({ facts: {}, gallery: [11, 99], cover: 11, tags: [] })).toBe('Wizard.BadRequest')
    expect(code({ facts: {}, gallery: [11, 11], cover: 11, tags: [] })).toBe('Wizard.BadRequest')
    expect(code({ facts: {}, gallery: [], cover: null, tags: [] })).toBe('Wizard.PhotosRequired')
  })

  it('the cover must be one of the gallery photos', () => {
    expect(code({ facts: {}, gallery: [11, 12], cover: 13, tags: [] })).toBe('Wizard.BadRequest')
  })

  it('refuses a year outside the form limits, a non-positive area, an unknown unit or an area without its unit', () => {
    const base = { gallery: [11], cover: 11, tags: [] }
    expect(code({ ...base, facts: { year: 1979 } })).toBe('Wizard.BadFact')
    expect(code({ ...base, facts: { year: 2021.5 } })).toBe('Wizard.BadFact')
    expect(ok({ ...base, facts: { year: 2021 } }).year).toBe(2021)
    expect(code({ ...base, facts: { areaValue: 0, areaUnit: 'm2' } })).toBe('Wizard.BadFact')
    expect(code({ ...base, facts: { areaValue: 5, areaUnit: 'km' } })).toBe('Wizard.BadFact')
    expect(code({ ...base, facts: { areaValue: 5 } })).toBe('Wizard.BadFact')
    expect(code({ ...base, facts: { city: 'x'.repeat(61) } })).toBe('Wizard.BadFact')
  })

  it('reads only its own keys: a price, a testimonial or a status in the body is not passed on', () => {
    const v = ok({ facts: { city: 'İstanbul', price: '50.000 TL' }, gallery: [11], cover: 11, tags: [], _status: 'published', testimonial: { quote: 'x' } })
    expect(Object.keys(v).sort()).toEqual(['areaUnit', 'areaValue', 'city', 'cover', 'district', 'gallery', 'tags', 'woodSpecies', 'year'])
  })

  it('refuses bad id lists', () => {
    expect(code({ facts: {}, gallery: [11], cover: 11, tags: [0] })).toBe('Wizard.BadRequest')
    expect(code({ facts: { woodSpecies: ['7'] }, gallery: [11], cover: 11, tags: [] })).toBe('Wizard.BadRequest')
    expect(code(null)).toBe('Wizard.PhotosRequired')
  })
})
