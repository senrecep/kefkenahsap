import { describe, expect, it } from 'vitest'

import type { ProjectFacts } from '@/ai/prompts/draftProject'
import { checkFacts, sourceInText, valueInSource } from './sourceMatch'

const none: ProjectFacts = { city: null, district: null, year: null, area: null, wood: null }
const woodTags = [
  { id: 7, name: 'İroko' },
  { id: 8, name: 'Meşe' },
]

describe('valueInSource / sourceInText (#299)', () => {
  // Expected values by hand: Turkish suffixes, the dotted/dotless i, NFD input and whole-word matching.
  it.each([
    ['Beykoz', "Beykoz'da", true],
    ['Beykoz', 'Beykoz’dan', true],
    ['İroko', 'iroko', true],
    ['iroko', 'irokodan', true],
    ['İstanbul', "İSTANBUL'da", true],
    ['Isparta', "ISPARTA'da", true],
    // Imported wood names are often written with a Latin capital I (Ireko, Ipe); the narration has a dotted i.
    ['Ireko', 'ireko', true],
    ['Ipe', 'ipe deck', true],
    ['Şile', "Şile'de", true],
    ['Beykoz', "Riva'da", false],
    ['Ada', 'Adana', false],
    ['Sarıyer', 'Sarı', false],
  ])('%s in “%s” → %s', (value, source, expected) => {
    expect(valueInSource(value, source)).toBe(expected)
  })

  it('finds the source phrase in the narration by whole words, not inside a longer word', () => {
    expect(sourceInText("Beykoz'da", "Geçen yaz Beykoz'da bir deck yaptık.")).toBe(true)
    expect(sourceInText('40 m²', "Beykoz'da 40 m² iroko")).toBe(true)
    expect(sourceInText('Ada', "Adana'da deck")).toBe(false)
    expect(sourceInText('2021', "Beykoz'da iroko deck")).toBe(false)
  })
})

describe('checkFacts (#299)', () => {
  const story = "Beykoz'da 2021'de 40 m² iroko deck yaptık."

  it('“Beykoz\'da 2021\'de 40 m² iroko”: district, year, area and wood match their sources', () => {
    const r = checkFacts(
      {
        ...none,
        district: { value: 'Beykoz', source: "Beykoz'da" },
        year: { value: 2021, source: "2021'de" },
        area: { value: 40, unit: 'm2', source: '40 m²' },
        wood: { value: 'iroko', source: 'iroko' },
      },
      story,
      woodTags,
    )
    expect(r.data).toEqual({ district: 'Beykoz', year: 2021, areaValue: 40, areaUnit: 'm2', woodSpecies: [7] })
    expect(r.facts).toEqual({
      district: { value: 'Beykoz', source: "Beykoz'da" },
      year: { value: 2021, source: "2021'de" },
      area: { value: 40, unit: 'm2', source: '40 m²' },
      wood: { value: 'İroko', source: 'iroko' },
    })
    expect(r.questions).toEqual([])
    expect(r.missing).toEqual(['city'])
  })

  it('a year and an area the narration never gave are dropped and become questions', () => {
    const r = checkFacts(
      { ...none, district: { value: 'Beykoz', source: "Beykoz'da" }, year: { value: 2021, source: '2021' }, area: { value: 40, unit: 'm2', source: '40 m²' } },
      "Beykoz'da iroko deck yaptık.",
      woodTags,
    )
    expect(r.data).toEqual({ district: 'Beykoz' })
    expect(r.questions).toEqual([
      { field: 'year', suggested: '2021', source: null, text: 'Yıl “2021” olarak yazılsın mı? Anlatımda geçmiyor.' },
      { field: 'area', suggested: '40 m²', source: null, text: 'Alan “40 m²” olarak yazılsın mı? Anlatımda geçmiyor.' },
    ])
    expect(r.missing).toEqual(['city', 'wood'])
  })

  it('Riva → Beykoz: a value its source does not say is asked, with the source shown', () => {
    const r = checkFacts({ ...none, district: { value: 'Beykoz', source: "Riva'da" } }, "Riva'da 30 m² deck yaptık.", woodTags)
    expect(r.data).toEqual({})
    expect(r.questions).toEqual([
      { field: 'district', suggested: 'Beykoz', source: "Riva'da", text: 'İlçe “Beykoz” olarak yazılsın mı? Anlatımda: “Riva\'da”.' },
    ])
  })

  it('5×4 metre is not 20 m², a unit the source does not give is asked', () => {
    const r = checkFacts({ ...none, area: { value: 20, unit: 'm2', source: '5×4 metre' } }, '5×4 metre teras', woodTags)
    expect(r.data).toEqual({})
    expect(r.questions.map((q) => q.field)).toEqual(['area'])
    const unit = checkFacts({ ...none, area: { value: 12, unit: 'm2', source: '12 metre' } }, '12 metre çit', woodTags)
    expect(unit.questions.map((q) => q.suggested)).toEqual(['12 m²'])
    const metre = checkFacts({ ...none, area: { value: 12, unit: 'm', source: '12 metre' } }, '12 metre çit', woodTags)
    expect(metre.data).toEqual({ areaValue: 12, areaUnit: 'm' })
  })

  it.each([
    ['1.200 m²', 1200],
    ['12,5 m²', 12.5],
    ['1.200,5 m²', 1200.5],
    ['2.5 m²', 2.5],
  ])('Turkish number “%s” reads as %d', (source, value) => {
    const r = checkFacts({ ...none, area: { value, unit: 'm2', source } }, `${source} deck yaptık.`, woodTags)
    expect(r.data).toEqual({ areaValue: value, areaUnit: 'm2' })
  })

  it('a wood the site has no tag for is asked, not written', () => {
    const r = checkFacts({ ...none, wood: { value: 'tik', source: 'tik' } }, 'tik deck', woodTags)
    expect(r.data).toEqual({})
    expect(r.questions).toEqual([{ field: 'wood', suggested: 'tik', source: 'tik', text: 'Ahşap türü “tik” olarak yazılsın mı? Anlatımda: “tik”.' }])
  })
})
