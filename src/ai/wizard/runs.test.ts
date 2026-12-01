import { describe, expect, it } from 'vitest'

import { canReadRun, freeSlug, guideDraftData, parseGuideRunInput, runErrorMessage, saveErrorOf } from './runs'

describe('parseGuideRunInput (#296)', () => {
  it('trims the topic, splits notes into lines and keeps positive photo ids', () => {
    const r = parseGuideRunInput({ topic: '  Deck bakımı ', notes: '- Yılda bir yağlanır\n\n• Önce yıkanır', mediaIds: [3, '7'] })
    expect(r.ok && r.value).toEqual({ topic: 'Deck bakımı', notes: ['Yılda bir yağlanır', 'Önce yıkanır'], mediaIds: [3, 7] })
  })

  it('allows no notes and no photos', () => {
    const r = parseGuideRunInput({ topic: 'Pergola' })
    expect(r.ok && r.value).toEqual({ topic: 'Pergola', notes: [], mediaIds: [] })
  })

  it('refuses a missing or too long topic, bad photo ids and too many photos', () => {
    const code = (v: unknown) => {
      const r = parseGuideRunInput(v)
      return r.ok ? 'ok' : r.errors[0]!.code
    }
    expect(code({ topic: '  ' })).toBe('Wizard.TopicRequired')
    expect(code({})).toBe('Wizard.TopicRequired')
    expect(code({ topic: 'x'.repeat(201) })).toBe('Wizard.TopicTooLong')
    expect(code({ topic: 'Deck', mediaIds: [0] })).toBe('Wizard.BadRequest')
    expect(code({ topic: 'Deck', mediaIds: 'all' })).toBe('Wizard.BadRequest')
    expect(code({ topic: 'Deck', mediaIds: Array.from({ length: 25 }, (_, i) => i + 1) })).toBe('Wizard.BadRequest')
    expect(code({ topic: 'Deck', notes: 'x'.repeat(4001) })).toBe('Draft.NotesTooLong')
    // The code's message says "en çok 40 madde ve 4.000 karakter": 41 short lines are refused, 40 pass.
    expect(code({ topic: 'Deck', notes: Array.from({ length: 41 }, (_, i) => `n${i}`).join('\n') })).toBe('Draft.NotesTooLong')
    expect(code({ topic: 'Deck', notes: Array.from({ length: 40 }, (_, i) => `n${i}`).join('\n') })).toBe('ok')
  })
})

describe('freeSlug (#296)', () => {
  it('keeps a free slug and adds the first free -N to a taken one', () => {
    expect(freeSlug('deck-bakimi', new Set())).toBe('deck-bakimi')
    expect(freeSlug('deck-bakimi', new Set(['deck-bakimi']))).toBe('deck-bakimi-2')
    expect(freeSlug('deck-bakimi', new Set(['deck-bakimi', 'deck-bakimi-2', 'deck-bakimi-3']))).toBe('deck-bakimi-4')
  })
})

describe('runErrorMessage (#296)', () => {
  it('says "yapay zekâ" and what to do; unknown codes get the general sentence', () => {
    expect(runErrorMessage('AI.BudgetExceeded')).toBe('Bu ay için yapay zekâ bütçesi doldu. Fotoğraf yükleme ve elle düzenleme çalışmaya devam eder.')
    expect(runErrorMessage('AI.BudgetInsufficient')).toMatch(/yapay zekâ bütçesinin kalanı/)
    // Shared by every wizard (guide #296, category text #302), so it names no kind.
    expect(runErrorMessage('Nope.Unknown')).toBe('Hazırlanamadı. Sihirbazı yeniden başlatın.')
    expect(runErrorMessage('AI.BudgetInsufficient')).not.toMatch(/yazı/i)
    for (const code of ['AI.BudgetExceeded', 'AI.AllModelsFailed', 'AI.PaymentRequired', 'Nope']) expect(runErrorMessage(code)).not.toMatch(/\bAI\b/)
  })
})

describe('canReadRun (#296)', () => {
  it('lets the admin read every run and an editor only their own', () => {
    expect(canReadRun({ id: 1, role: 'admin' }, { user: 2 })).toBe(true)
    expect(canReadRun({ id: 2, role: 'editor' }, { user: 2 })).toBe(true)
    expect(canReadRun({ id: 2, role: 'editor' }, { user: { id: 2 } })).toBe(true)
    expect(canReadRun({ id: 3, role: 'editor' }, { user: 2 })).toBe(false)
    expect(canReadRun({ id: 3, role: 'editor' }, { user: null })).toBe(false)
    expect(canReadRun(null, { user: 2 })).toBe(false)
  })
})

describe('guideDraftData (#296)', () => {
  const output = {
    title: 'Deck bakımı',
    excerpt: 'Deck yılda bir yağlanır.',
    bodyMarkdown: '## Bakım',
    faq: [{ q: 'Ne sıklıkla?', a: 'Yılda bir.' }],
    seo: { title: 'Deck bakımı rehberi', description: 'Deck nasıl bakılır.' },
    coverMediaId: 5,
    relatedCategoryIds: [2],
    _status: 'published',
  }

  it('builds the guide field by field: nothing outside the schema, never _status', () => {
    const body = { root: { type: 'root' } }
    const data = guideDraftData(output, { slug: 'deck-bakimi', body })
    expect(data).toEqual({
      title: 'Deck bakımı',
      slug: 'deck-bakimi',
      excerpt: 'Deck yılda bir yağlanır.',
      body,
      faq: [{ q: 'Ne sıklıkla?', a: 'Yılda bir.' }],
      seo: { title: 'Deck bakımı rehberi', description: 'Deck nasıl bakılır.' },
      cover: 5,
      relatedCategories: [2],
    })
    expect(data).not.toHaveProperty('_status')
  })

  it('leaves the cover out when the model chose none', () => {
    expect(guideDraftData({ ...output, coverMediaId: null }, { slug: 's', body: {} })).not.toHaveProperty('cover')
  })
})

describe('saveErrorOf (#297, "Taslağı kaydet")', () => {
  it('a refused update is not told to retry: 403 forbidden, 400 validation, 404 gone, anything else unexpected', () => {
    const code = (e: unknown) => [saveErrorOf(e, 7).code, saveErrorOf(e, 7).type]
    expect(code({ status: 403, message: 'You are not allowed to perform this action.' })).toEqual(['Run.SaveForbidden', 'Forbidden'])
    expect(code({ status: 400, message: 'The following field is invalid: title' })).toEqual(['Run.SaveInvalid', 'Validation'])
    expect(code({ status: 404 })).toEqual(['Run.DraftGone', 'NotFound'])
    expect(code(new Error('db down'))).toEqual(['Run.SaveFailed', 'Unexpected'])
  })
})
