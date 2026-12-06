import { describe, expect, it } from 'vitest'

import { TURKISH_RULES } from './turkish'
import { WIZARD_GUIDE_PROMPT_VERSION, wizardGuideInput, WizardGuideSchema, wizardGuideSystem } from './wizardGuide'

const valid = {
  title: 'Iroko deck mi, thermowood mu?',
  excerpt: 'Havuz kenarında iki malzeme de kullanılır; seçim bakım alışkanlığına bağlıdır.',
  bodyMarkdown: '## Fark nedir?\n\nMetin.',
  faq: [{ q: 'Yağlama gerekir mi?', a: 'Evet, yılda bir.' }],
  seo: { title: 'Iroko mu thermowood mu?', description: 'Havuz kenarı deck için iki malzemenin karşılaştırması.' },
  coverMediaId: 12,
  relatedCategoryIds: [3],
}

describe('WizardGuideSchema (#295)', () => {
  it('accepts a full package; the cover may be null', () => {
    expect(WizardGuideSchema.safeParse(valid).success).toBe(true)
    expect(WizardGuideSchema.safeParse({ ...valid, coverMediaId: null }).success).toBe(true)
  })

  it('has exactly the planned fields: no price or year field', () => {
    expect(Object.keys(WizardGuideSchema.shape).sort()).toEqual(['bodyMarkdown', 'coverMediaId', 'excerpt', 'faq', 'relatedCategoryIds', 'seo', 'title'])
    expect(Object.keys(WizardGuideSchema.shape.seo.shape).sort()).toEqual(['description', 'title'])
  })

  it('holds the Google title to 60 and the description to 155 characters', () => {
    const seo = (title: number, description: number) =>
      WizardGuideSchema.safeParse({ ...valid, seo: { title: 'x'.repeat(title), description: 'y'.repeat(description) } }).success
    expect(seo(60, 155)).toBe(true)
    expect(seo(61, 155)).toBe(false)
    expect(seo(60, 156)).toBe(false)
  })

  it('FAQ items use the guides field names (q, a) and need both', () => {
    expect(WizardGuideSchema.safeParse({ ...valid, faq: [{ q: 'Soru?', a: '' }] }).success).toBe(false)
    expect(WizardGuideSchema.safeParse({ ...valid, faq: [{ question: 'Soru?', answer: 'Cevap.' }] }).success).toBe(false)
  })

  it('drops anything outside the schema, e.g. _status', () => {
    const r = WizardGuideSchema.parse({ ...valid, _status: 'published', price: '12.000 TL' })
    expect(r).not.toHaveProperty('_status')
    expect(r).not.toHaveProperty('price')
  })
})

describe('wizardGuideSystem / wizardGuideInput', () => {
  it('embeds the version-pinned Turkish rules, the site facts and today', () => {
    const s = wizardGuideSystem(['Firma adı: Kefken Ahşap'], '2026-11-30')
    expect(WIZARD_GUIDE_PROMPT_VERSION).toBe('wizardGuide@1')
    expect(s).toContain(TURKISH_RULES)
    expect(s).toContain('- Firma adı: Kefken Ahşap')
    expect(s).toContain('2026-11-30')
    expect(s).toContain('![media:N]()')
  })

  it('says so when there are no site facts', () => {
    expect(wizardGuideSystem([], '2026-11-30')).toContain('- (yok)')
  })

  it('sends topic, notes, candidate photos and categories as JSON', () => {
    const input = wizardGuideInput({ topic: 'Deck', notes: ['iroko'], photos: [{ id: 7, caption: 'Havuz kenarı' }], categories: [{ id: 3, name: 'Deck' }] })
    expect(JSON.parse(input)).toEqual({ topic: 'Deck', notes: ['iroko'], photos: [{ id: 7, caption: 'Havuz kenarı' }], categories: [{ id: 3, name: 'Deck' }] })
  })
})
