import { describe, expect, it } from 'vitest'

import { runErrorMessage } from '@/ai/wizard/runs'
import { parseProjectRunInput, projectDraftData, projectLinks, visionIds } from './project'

describe('parseProjectRunInput (#299)', () => {
  const code = (v: unknown) => {
    const r = parseProjectRunInput(v)
    return r.ok ? 'ok' : r.errors[0]!.code
  }

  it('trims the narration and keeps the photo ids in the order they were picked', () => {
    const r = parseProjectRunInput({ narration: "  Beykoz'da iroko deck. ", mediaIds: [9, '3', 5] })
    expect(r.ok && r.value).toEqual({ narration: "Beykoz'da iroko deck.", mediaIds: [9, 3, 5] })
  })

  it('needs a narration and 1–24 distinct photos', () => {
    expect(code({ narration: ' ', mediaIds: [1] })).toBe('Wizard.NarrationRequired')
    expect(code({ narration: 'x'.repeat(4001), mediaIds: [1] })).toBe('Wizard.NarrationTooLong')
    expect(code({ narration: 'deck' })).toBe('Wizard.PhotosRequired')
    expect(code({ narration: 'deck', mediaIds: [] })).toBe('Wizard.PhotosRequired')
    expect(code({ narration: 'deck', mediaIds: [1, 0] })).toBe('Wizard.BadRequest')
    expect(code({ narration: 'deck', mediaIds: [1, 1] })).toBe('Wizard.BadRequest')
    expect(code({ narration: 'deck', mediaIds: Array.from({ length: 25 }, (_, i) => i + 1) })).toBe('Wizard.BadRequest')
    expect(code({ narration: 'x'.repeat(4000), mediaIds: Array.from({ length: 24 }, (_, i) => i + 1) })).toBe('ok')
  })
})

describe('visionIds (#299, karar 91)', () => {
  it('sends at most the first 6 picked photos to the model', () => {
    expect(visionIds([9, 8, 7, 6, 5, 4, 3])).toEqual([9, 8, 7, 6, 5, 4])
    expect(visionIds([2])).toEqual([2])
  })
})

describe('projectLinks (#299)', () => {
  it('takes categories from media.category and the union of media.tags, deduped, in picked order', () => {
    expect(
      projectLinks([
        { category: 4, tags: [11, 12] },
        { category: null, tags: [12, 13] },
        { category: 2, tags: null },
        { category: 4, tags: [{ id: 11 }, { id: 14 }] },
      ]),
    ).toEqual({ categories: [4, 2], tags: [11, 12, 13, 14] })
  })
})

describe('projectDraftData (#299)', () => {
  it('builds the project field by field: künye only from checked facts, never _status, testimonial or price', () => {
    const story = { root: { type: 'root' } }
    const output = {
      title: "Beykoz'da iroko deck",
      storyMarkdown: 'Deck',
      coverMediaId: 5,
      facts: { city: null, district: { value: 'X', source: 'X' }, year: null, area: null, wood: null },
      _status: 'published',
      testimonial: { quote: 'Harika', author: 'Ali' },
      price: '50.000 TL',
    }
    const data = projectDraftData(output, {
      slug: 'beykozda-iroko-deck',
      story,
      gallery: [9, 5],
      links: { categories: [4], tags: [11] },
      facts: { district: 'Beykoz', year: 2021 },
    })
    expect(data).toEqual({
      title: "Beykoz'da iroko deck",
      slug: 'beykozda-iroko-deck',
      story,
      cover: 5,
      gallery: [9, 5],
      categories: [4],
      tags: [11],
      district: 'Beykoz',
      year: 2021,
    })
  })

  it('a cover outside the picked photos falls back to the first picked one', () => {
    const output = { title: 't', storyMarkdown: 's', coverMediaId: 999, facts: { city: null, district: null, year: null, area: null, wood: null } }
    expect(projectDraftData(output, { slug: 's', story: {}, gallery: [9, 5], links: { categories: [], tags: [] }, facts: {} }).cover).toBe(9)
  })
})

describe('runErrorMessage for a project run (#299)', () => {
  it('names the project, not the guide', () => {
    expect(runErrorMessage('Nope', 'draftProject')).toBe('Proje hazırlanamadı. Sihirbazı yeniden başlatın.')
    expect(runErrorMessage('AI.BudgetInsufficient', 'draftProject')).toBe(
      'Bu proje aylık yapay zekâ bütçesinin kalanını aşabilir. Anlatımı kısaltın ya da yöneticiden bütçeyi artırmasını isteyin.',
    )
    expect(runErrorMessage('AI.BudgetExceeded', 'draftProject')).toBe(runErrorMessage('AI.BudgetExceeded'))
    // Other kinds share the kindless sentence (#302).
    expect(runErrorMessage('Nope')).toBe('Hazırlanamadı. Sihirbazı yeniden başlatın.')
  })
})
