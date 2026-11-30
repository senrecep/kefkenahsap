import { describe, expect, it } from 'vitest'

import { DRAFT_CATEGORY_PROMPT_VERSION, draftCategoryInput, DraftCategorySchema, draftCategorySystem } from './draftCategory'
import { TURKISH_RULES } from './turkish'

const words = (n: number) => Array.from({ length: n }, (_, i) => `kelime${i}`).join(' ')
const valid = {
  shortDesc: 'Bahçe ve teras için ölçüye göre ahşap deck yapıyoruz.',
  bodyMarkdown: `## Deck nedir?\n\n${words(320)}`,
  faq: [{ q: 'Deck ne kadar dayanır?', a: 'Bakımına bağlıdır.' }],
}

describe('DraftCategorySchema (#302, karar 78)', () => {
  it('has exactly the planned fields: no price, year or claim field (karar 34)', () => {
    expect(Object.keys(DraftCategorySchema.shape).sort()).toEqual(['bodyMarkdown', 'faq', 'shortDesc'])
    expect(DraftCategorySchema.safeParse(valid).success).toBe(true)
  })

  it('holds the body to 300–600 words (karar 24)', () => {
    const body = (n: number) => DraftCategorySchema.safeParse({ ...valid, bodyMarkdown: words(n) }).success
    expect([body(299), body(300), body(600), body(601)]).toEqual([false, true, true, false])
  })

  it('counts words, not Markdown marks: headings and list markers add nothing', () => {
    const md = `## Deck bakımı\n\n- ${words(149)}\n- ${words(149)}`
    // 2 heading words + 298 list words = 300; "##" and "-" are not words.
    expect(DraftCategorySchema.safeParse({ ...valid, bodyMarkdown: md }).success).toBe(true)
    expect(DraftCategorySchema.safeParse({ ...valid, bodyMarkdown: md.replace('## Deck bakımı', '##') }).success).toBe(false)
  })

  it('counts the body the category keeps: table rows, images and link URLs do not count (#302)', () => {
    // 298 words + a 4-word table row + a 1-token image = 303 raw tokens, 298 after cleanCategoryMarkdown.
    const md = `${words(298)}\n\n| Fiyat | 100 TL | m2 |\n\n![media:5]()`
    expect(DraftCategorySchema.safeParse({ ...valid, bodyMarkdown: md }).success).toBe(false)
    expect(DraftCategorySchema.safeParse({ ...valid, bodyMarkdown: md.replace(words(298), words(300)) }).success).toBe(true)
  })

  it('needs a filled FAQ: at least one question, each with an answer', () => {
    expect(DraftCategorySchema.safeParse({ ...valid, faq: [] }).success).toBe(false)
    expect(DraftCategorySchema.safeParse({ ...valid, faq: [{ q: 'Soru?', a: '  ' }] }).success).toBe(false)
    expect(DraftCategorySchema.safeParse({ ...valid, faq: [{ q: ' ', a: 'Cevap.' }] }).success).toBe(false)
  })

  it('needs a short description', () => {
    expect(DraftCategorySchema.safeParse({ ...valid, shortDesc: ' ' }).success).toBe(false)
  })

  it('drops anything outside the schema, e.g. priceGuide and _status', () => {
    const r = DraftCategorySchema.safeParse({ ...valid, priceGuide: { min: 1 }, _status: 'published' })
    expect(r.success && Object.keys(r.data).sort()).toEqual(['bodyMarkdown', 'faq', 'shortDesc'])
  })
})

describe('draftCategorySystem / draftCategoryInput', () => {
  it('forbids prices and tables, lists the facts and carries the Turkish rules', () => {
    const s = draftCategorySystem(['Firma adı: Kefken Ahşap'], '2026-12-01')
    expect(s).toContain('Fiyat')
    expect(s).toContain('Tablo')
    expect(s).toContain('- Firma adı: Kefken Ahşap')
    expect(s).toContain('2026-12-01')
    expect(s).toContain(TURKISH_RULES)
    expect(draftCategorySystem([], '2026-12-01')).toContain('- (yok)')
    expect(DRAFT_CATEGORY_PROMPT_VERSION).toBe('draftCategory@1')
  })

  it('sends only the name, notes and photo captions', () => {
    expect(JSON.parse(draftCategoryInput({ name: 'Deck', notes: ['iroko'], photos: ['Havuz kenarı deck'] }))).toEqual({
      name: 'Deck',
      notes: ['iroko'],
      photos: ['Havuz kenarı deck'],
    })
  })
})
