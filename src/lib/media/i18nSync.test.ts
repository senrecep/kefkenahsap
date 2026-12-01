import { describe, expect, it } from 'vitest'

import { awaitingLocales, backfillSync, changedFields, type I18nSync, planSync, rebasePlan, remainingPending, settleSync, textHash } from './i18nSync'

// Provenance of a locale field the AI wrote from a given TR text.
const made = (tr: string, ai: string) => ({ src: textHash(tr), ai: textHash(ai) })

describe('textHash', () => {
  it('treats null, missing, empty and edge spaces as the same text', () => {
    expect(textHash(null)).toBe(textHash(''))
    expect(textHash(undefined)).toBe(textHash('  '))
    expect(textHash(' Deck ')).toBe(textHash('Deck'))
    expect(textHash('Deck')).not.toBe(textHash('deck'))
  })
})

describe('changedFields (TR edit detection)', () => {
  it('lists the sent fields whose text differs from the stored one', () => {
    expect(changedFields({ title: 'Yeni', alt: 'Aynı' }, { title: 'Eski', alt: 'Aynı', caption: 'x' })).toEqual(['title'])
  })
  it('an empty string over a null is not a change (the Galeri editor sends "" for an empty title)', () => {
    expect(changedFields({ title: '', alt: 'a' }, { title: null, alt: 'a' })).toEqual([])
  })
  it('fields not sent are not changes', () => {
    expect(changedFields({ status: 'approved' } as never, { title: 'x' })).toEqual([])
  })
  it('a non-string value (a locale: "all" write sends { tr, en, … }) is not a TR change', () => {
    expect(changedFields({ title: { tr: 'Yeni' } } as never, { title: 'Eski' })).toEqual([])
    expect(changedFields({ alt: 'a' }, { alt: { tr: 'a' } } as never)).toEqual([])
  })
  it('a create (no stored doc) with text counts as changed', () => {
    expect(changedFields({ alt: 'a' }, null)).toEqual(['alt'])
  })
})

describe('planSync (which locale fields the job may write)', () => {
  const tr = { title: 'Yeni başlık', alt: 'Yeni alt', caption: 'Açıklama' }

  it('rewrites a field whose locale text is still the AI text, and marks a hand-edited one stale', () => {
    const sync: I18nSync = {
      prov: { en: { alt: made('Eski alt', 'Old alt') }, de: { alt: made('Eski alt', 'Alter Alt') } },
      pending: ['alt'],
    }
    const plan = planSync({
      tr,
      locales: { en: { alt: 'Old alt' }, de: { alt: 'Von Hand geändert' } },
      sync,
      force: false,
    })
    expect(plan.translate).toEqual({ en: ['alt'] })
    expect(plan.clear).toEqual({})
    expect(plan.edited).toEqual(['de'])
  })

  it('translates only the changed fields', () => {
    const sync: I18nSync = { prov: { en: { title: made('Eski', 'Old'), alt: made('Yeni alt', 'New alt') } }, pending: ['title'] }
    const plan = planSync({ tr, locales: { en: { title: 'Old', alt: 'New alt' } }, sync, force: false })
    expect(plan.translate).toEqual({ en: ['title'] })
  })

  it('a field whose provenance names an older TR text needs work even when not pending (lost or retried job)', () => {
    const sync: I18nSync = { prov: { en: { caption: made('Eski açıklama', 'Old caption') } } }
    const plan = planSync({ tr, locales: { en: { caption: 'Old caption' } }, sync, force: false })
    expect(plan.translate).toEqual({ en: ['caption'] })
  })

  it('a locale already made from the current TR text needs nothing (a retried job does not pay twice)', () => {
    const sync: I18nSync = { prov: { en: { alt: made('Yeni alt', 'New alt') } }, pending: ['alt'] }
    const plan = planSync({ tr, locales: { en: { alt: 'New alt' } }, sync, force: false })
    expect(plan.translate).toEqual({})
    expect(plan.edited).toEqual([])
  })

  it('an empty locale field is filled; a locale without provenance but with text is hand-made (seeded) and goes stale', () => {
    const plan = planSync({ tr, locales: { ru: { alt: '' }, ar: { alt: 'نص مراجع يدويًا' } }, sync: { pending: ['alt'] }, force: false })
    expect(plan.translate).toEqual({ ru: ['alt'] })
    expect(plan.edited).toEqual(['ar'])
  })

  it('an emptied TR field clears the AI-made locale text and is never sent to the model', () => {
    const sync: I18nSync = { prov: { en: { caption: made('Açıklama', 'Caption') } }, pending: ['caption'] }
    const plan = planSync({ tr: { ...tr, caption: '' }, locales: { en: { caption: 'Caption' } }, sync, force: false })
    expect(plan.translate).toEqual({})
    expect(plan.clear).toEqual({ en: ['caption'] })
  })

  it('force (the explicit button) rewrites every non-empty TR field in every locale, hand-edited ones too', () => {
    const plan = planSync({
      tr: { title: 'Başlık', alt: 'Alt', caption: '' },
      locales: { en: { title: 'Hand', alt: 'Hand' }, de: {} },
      sync: null,
      force: true,
    })
    expect(plan.translate).toEqual({ en: ['title', 'alt'], de: ['title', 'alt'] })
    expect(plan.edited).toEqual([])
  })
})

describe('planSync force never clears', () => {
  it('an empty TR field leaves the locale text alone even under force', () => {
    const plan = planSync({ tr: { title: 'Başlık', caption: '' }, locales: { en: { title: 'Hand', caption: 'Hand caption' } }, sync: null, force: true })
    expect(plan.translate).toEqual({ en: ['title'] })
    expect(plan.clear).toEqual({})
  })
})

describe('rebasePlan (texts changed while the model was answering)', () => {
  it('drops a planned field whose locale text changed meanwhile and marks that locale edited', () => {
    const plan = { translate: { en: ['alt' as const], de: ['alt' as const, 'title' as const] }, clear: { ru: ['caption' as const] }, edited: ['ar'] }
    const before = { en: { alt: 'Old' }, de: { alt: 'Alt', title: 'Titel' }, ru: { caption: 'Подпись' } }
    const after = { en: { alt: 'Old' }, de: { alt: 'Von Hand', title: 'Titel' }, ru: { caption: 'Вручную' } }
    expect(rebasePlan(plan, before, after)).toEqual({ translate: { en: ['alt'], de: ['title'] }, clear: {}, edited: ['ar', 'de', 'ru'] })
  })
  it('nothing changed: the plan stays', () => {
    const plan = { translate: { en: ['alt' as const] }, clear: {}, edited: [] }
    expect(rebasePlan(plan, { en: { alt: 'x' } }, { en: { alt: ' x ' } })).toEqual(plan)
  })
})

describe('remainingPending (TR edits made during a run stay pending)', () => {
  it('keeps the pending fields whose TR text changed after the run read it', () => {
    expect(remainingPending(['alt', 'title'], { alt: 'A', title: 'T' }, { alt: 'A', title: 'T2' })).toEqual(['title'])
  })
  it('nothing changed meanwhile: nothing stays pending', () => {
    expect(remainingPending(['alt'], { alt: 'A' }, { alt: 'A' })).toBeUndefined()
    expect(remainingPending(undefined, { alt: 'A' }, { alt: 'B' })).toBeUndefined()
  })
})

describe('settleSync (the stored state after a job)', () => {
  const tr = { title: 'Başlık', alt: 'Alt metin', caption: '' }

  it('records provenance of what was written, clears pending, keeps and adds stale locales', () => {
    const before: I18nSync = { prov: { en: { caption: made('Eski', 'Old') } }, pending: ['alt', 'caption'], stale: { ar: 'edited' } }
    const next = settleSync({
      sync: before,
      tr,
      plan: { translate: { en: ['alt'] }, clear: { en: ['caption'] }, edited: ['de'] },
      written: { en: { alt: 'Alt text' } },
      failed: false,
    })
    expect(next).toEqual({
      prov: { en: { alt: { src: textHash('Alt metin'), ai: textHash('Alt text') } } },
      stale: { ar: 'edited', de: 'edited' },
    })
  })

  it('a locale written again is no longer stale', () => {
    const next = settleSync({
      sync: { stale: { de: 'edited', ru: 'failed' } },
      tr,
      plan: { translate: { de: ['title'], ru: ['title'] }, clear: {}, edited: [] },
      written: { de: { title: 'Titel' }, ru: { title: 'Заголовок' } },
      failed: false,
    })
    expect(next.stale).toBeUndefined()
  })

  it('a failed or refused call marks the locales that needed work as "failed", never over "edited"', () => {
    const next = settleSync({
      sync: { pending: ['alt'] },
      tr,
      plan: { translate: { en: ['alt'], de: ['alt'] }, clear: {}, edited: ['ar'] },
      written: {},
      failed: true,
    })
    expect(next).toEqual({ stale: { en: 'failed', de: 'failed', ar: 'edited' } })
  })
})

describe('backfillSync (seeded photos: their non-TR texts came from the seed AI pipeline)', () => {
  it('records the current TR text as source and the current locale text as AI text, skipping empty locale fields', () => {
    const sync = backfillSync({ title: 'Kamelya', alt: 'Çam kamelya', caption: null }, { en: { title: 'Gazebo', alt: '' }, de: { title: 'Pavillon', alt: 'Kiefernpavillon' } })
    expect(sync).toEqual({
      prov: {
        en: { title: { src: textHash('Kamelya'), ai: textHash('Gazebo') } },
        de: { title: { src: textHash('Kamelya'), ai: textHash('Pavillon') }, alt: { src: textHash('Çam kamelya'), ai: textHash('Kiefernpavillon') } },
      },
    })
  })
  it('a photo with no non-TR text gets nothing to record', () => {
    expect(backfillSync({ title: 'Kamelya' }, { en: {}, de: { alt: ' ' } })).toBeNull()
  })
  it('after a backfill, a TR edit makes the job rewrite the locale (it reads as AI text)', () => {
    const tr = { alt: 'Çam kamelya' }
    const sync = { ...backfillSync(tr, { en: { alt: 'Pine gazebo' } })!, pending: ['alt' as const] }
    expect(planSync({ tr: { alt: 'Teak kamelya' }, locales: { en: { alt: 'Pine gazebo' } }, sync, force: false }).translate).toEqual({ en: ['alt'] })
  })
})

describe('planSync over other fields (#303: documents; every field pending)', () => {
  const fields = ['title', 'body'] as const
  const tr = { title: 'Deck bakımı', body: '["Yılda bir"]' }

  it('every field pending: empty or AI-owned changed fields are translated, hand text is kept, unchanged ones skipped', () => {
    const sync: I18nSync<(typeof fields)[number]> = { prov: { de: { title: made('Deck bakımı', 'Deckpflege'), body: made('["Eski"]', '["Alt"]') } }, pending: [...fields] }
    const plan = planSync({
      tr,
      locales: { en: { title: 'Deck care (by hand)', body: '' }, de: { title: 'Deckpflege', body: '["Alt"]' } },
      sync,
      force: false,
      fields,
    })
    expect(plan).toEqual({ translate: { en: ['body'], de: ['body'] }, clear: {}, edited: ['en'] })
  })

  it('nothing changed since the last run → nothing to do (no model call)', () => {
    const sync: I18nSync<(typeof fields)[number]> = { prov: { en: { title: made(tr.title, 'Deck care'), body: made(tr.body, '["Once a year"]') } }, pending: [...fields] }
    const plan = planSync({ tr, locales: { en: { title: 'Deck care', body: '["Once a year"]' } }, sync, force: false, fields })
    expect(plan).toEqual({ translate: {}, clear: {}, edited: [] })
  })
})

describe('awaitingLocales (#303 "Çevirisi bekleyenler")', () => {
  const sync: I18nSync<'title' | 'body'> = { prov: { en: { title: made('Deck', 'Deck care') }, de: { body: made('x', 'y') } } }

  it('a locale the AI wrote whose draft text is not the published text waits for the admin', () => {
    const draft = { en: { title: 'Deck care', body: '' }, de: { title: '', body: 'y' } }
    const published = { en: { title: '', body: '' }, de: { title: '', body: 'y' } }
    expect(awaitingLocales(sync, draft, published)).toEqual(['en'])
  })

  it('published as it is (or edited by hand and published) → not waiting; no AI provenance → never listed', () => {
    const same = { en: { title: 'Deck care (fixed)' }, de: { body: 'y' }, ru: { title: 'Unpublished hand draft' } }
    expect(awaitingLocales(sync, same, { en: { title: 'Deck care (fixed)' }, de: { body: 'y' }, ru: {} })).toEqual([])
    expect(awaitingLocales(null, same, {})).toEqual([])
  })
})
