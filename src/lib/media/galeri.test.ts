import { describe, expect, it } from 'vitest'
import type { Where } from 'payload'

import { aiReview, aiStalled, editChanges, FILTER_PARAM, filterFromParam, fitWithin, localesStatus, mediaBadge, mediaWhere, openingFilter, PAGE_SIZE, reorder, stillQueued, tagGroups, trashLabel, whereParams, whereUsedLines } from './galeri'
import type { TagRef } from './taxonomy'

describe('fitWithin (client downscale to a 2560px long edge, PLAN §4)', () => {
  it('scales a landscape photo so the long edge is 2560', () => {
    // 4032×3024 (12 MP phone): 3024 × 2560/4032 = 1920
    expect(fitWithin(4032, 3024, 2560)).toEqual({ width: 2560, height: 1920 })
  })

  it('scales a portrait photo by its height', () => {
    // 3000×4000: 3000 × 2560/4000 = 1920
    expect(fitWithin(3000, 4000, 2560)).toEqual({ width: 1920, height: 2560 })
  })

  it('never upscales a small image', () => {
    expect(fitWithin(800, 600, 2560)).toEqual({ width: 800, height: 600 })
  })

  it('rounds to whole pixels', () => {
    // 5000×3333: 3333 × 2560/5000 = 1706.496 → 1706
    expect(fitWithin(5000, 3333, 2560)).toEqual({ width: 2560, height: 1706 })
  })
})

describe('mediaBadge (status → Turkish badge)', () => {
  const NOW = Date.parse('2026-10-18T12:00:00Z')
  const fresh = { updatedAt: '2026-10-18T11:55:00Z' } // 5 min old: the job may still be running
  const old = { updatedAt: '2026-10-18T11:40:00Z' } // 20 min old: no job is still working on it
  const failedBadge = { tone: 'bad', label: 'Hazırlanamadı' }

  it('maps approved and hidden directly', () => {
    expect(mediaBadge({ status: 'approved' }, NOW, true)).toEqual({ tone: 'ok', label: 'Sitede' })
    expect(mediaBadge({ status: 'hidden' }, NOW, true)).toEqual({ tone: 'muted', label: 'Gizli' })
  })

  it('shows "AI hazırlıyor…" for a fresh pending image with no suggestion and no alt yet', () => {
    expect(mediaBadge({ status: 'pending', ...fresh }, NOW, true)).toEqual({ tone: 'busy', label: 'Yapay zekâ hazırlıyor' })
    expect(mediaBadge({ status: 'pending', aiSuggestion: null, alt: '', ...fresh }, NOW, true)).toEqual({ tone: 'busy', label: 'Yapay zekâ hazırlıyor' })
  })

  it('shows "Onay bekliyor" once there is a suggestion or alt text to review', () => {
    expect(mediaBadge({ status: 'pending', aiSuggestion: { at: '2026-10-14' }, ...old }, NOW, true)).toEqual({ tone: 'wait', label: 'Onayınızı bekliyor' })
    expect(mediaBadge({ status: 'pending', alt: 'Teras deck', ...old }, NOW, true)).toEqual({ tone: 'wait', label: 'Onayınızı bekliyor' })
  })

  it('treats a missing status as pending (field default)', () => {
    expect(mediaBadge({ status: null, ...fresh }, NOW, true).label).toBe('Yapay zekâ hazırlıyor')
  })

  it('#216: a recorded failure replaces "AI hazırlıyor…" at once', () => {
    expect(mediaBadge({ status: 'pending', aiFailure: { code: 'Media.StorageReadFailed', at: '2026-10-18T11:59:00Z' }, ...fresh }, NOW, true)).toEqual(failedBadge)
  })

  it('#216: a photo nothing has touched for 15 minutes cannot say "AI hazırlıyor…" (the job row is gone)', () => {
    expect(mediaBadge({ status: 'pending', ...old }, NOW, true)).toEqual(failedBadge)
    expect(mediaBadge({ status: 'pending', updatedAt: '2026-10-18T11:45:00Z' }, NOW, true).label).toBe('Hazırlanamadı') // exactly 15 min
    expect(mediaBadge({ status: 'pending', updatedAt: '2026-10-18T11:45:01Z' }, NOW, true).label).toBe('Yapay zekâ hazırlıyor')
  })

  it('#216: with AI off a pending photo with nothing to review says "AI kapalı", never "hazırlıyor" or the error', () => {
    const off = { tone: 'muted', label: 'Yapay zekâ kapalı' }
    expect(mediaBadge({ status: 'pending', ...fresh }, NOW, false)).toEqual(off)
    expect(mediaBadge({ status: 'pending', ...old }, NOW, false)).toEqual(off)
    expect(mediaBadge({ status: 'pending', aiFailure: { code: 'x' }, ...old }, NOW, false)).toEqual(off)
    expect(mediaBadge({ status: 'pending', alt: 'Teras', ...old }, NOW, false).label).toBe('Onayınızı bekliyor')
    expect(aiStalled({ status: 'pending', ...old }, NOW, false)).toBe(false)
  })

  it('#216: aiStalled drives the "Yeniden dene" button; a suggestion or approved status never stalls', () => {
    expect(aiStalled({ status: 'pending', ...old }, NOW, true)).toBe(true)
    expect(aiStalled({ status: 'pending', ...fresh }, NOW, true)).toBe(false)
    expect(aiStalled({ status: 'pending', aiFailure: { code: 'AI.AllModelsFailed' }, ...fresh }, NOW, true)).toBe(true)
    expect(aiStalled({ status: 'pending', aiSuggestion: { at: 'x' }, aiFailure: { code: 'x' }, ...old }, NOW, true)).toBe(false)
    expect(aiStalled({ status: 'approved', ...old }, NOW, true)).toBe(false)
  })

  // #287: whether a tagImage job row is still queued/running for the photo (success deletes the row, so it never says "done").
  const busy = { tone: 'busy', label: 'Yapay zekâ hazırlıyor' }
  const ready = { tone: 'wait', label: 'Onayınızı bekliyor' }
  const failure = { aiFailure: { code: 'AI.AllModelsFailed', at: '2026-10-18T11:58:00Z' } }
  it.each([
    // job,  alt,         aiFailure, badge
    [true, 'Teras deck', false, ready],
    [true, 'Teras deck', true, ready],
    [false, 'Teras deck', false, ready],
    [false, 'Teras deck', true, ready],
    [true, '', false, busy],
    [true, '', true, failedBadge], // the failure is the last run's outcome: a retry clears it before it queues again
    [false, '', false, failedBadge], // no job and nothing written: no need to wait 15 minutes
    [false, '', true, failedBadge],
  ] as const)('#287: job %s × alt %j × aiFailure %s', (job, alt, failed, badge) => {
    expect(mediaBadge({ status: 'pending', alt, ...(failed && failure), ...fresh }, NOW, true, job)).toEqual(badge)
  })

  it('#287: a job row older than 15 minutes is stuck (its process died), so the card still stops waiting', () => {
    expect(mediaBadge({ status: 'pending', ...old }, NOW, true, true)).toEqual(failedBadge)
    expect(aiStalled({ status: 'pending', ...fresh }, NOW, true, false)).toBe(true)
    expect(aiStalled({ status: 'pending', ...fresh }, NOW, true, true)).toBe(false)
  })

  it('#287: AI off or a published photo ignores the job state', () => {
    expect(mediaBadge({ status: 'pending', ...fresh }, NOW, false, false)).toEqual({ tone: 'muted', label: 'Yapay zekâ kapalı' })
    expect(mediaBadge({ status: 'approved', ...fresh }, NOW, true, false)).toEqual({ tone: 'ok', label: 'Sitede' })
  })
})

describe('reorder (optimistic list + Payload /api/reorder request)', () => {
  const list = [
    { id: 1, _media_media_order: 'a0' },
    { id: 2, _media_media_order: 'a1' },
    { id: 3, _media_media_order: 'a2' },
  ]
  const ids = (l: { id: number }[]) => l.map((d) => d.id)

  it('moving up places the item before its upper neighbour (less than it)', () => {
    const r = reorder(list, 2, 1)!
    expect(ids(r.next)).toEqual([1, 3, 2])
    expect(r.request).toEqual({ id: 3, newKeyWillBe: 'less', target: { id: 2, key: 'a1' } })
  })

  it('moving down places the item after its lower neighbour (greater than it)', () => {
    const r = reorder(list, 0, 1)!
    expect(ids(r.next)).toEqual([2, 1, 3])
    expect(r.request).toEqual({ id: 1, newKeyWillBe: 'greater', target: { id: 2, key: 'a1' } })
  })

  it('a drag across several slots targets the item at the drop index', () => {
    const r = reorder(list, 0, 2)!
    expect(ids(r.next)).toEqual([2, 3, 1])
    expect(r.request).toEqual({ id: 1, newKeyWillBe: 'greater', target: { id: 3, key: 'a2' } })
    const up = reorder(list, 2, 0)!
    expect(ids(up.next)).toEqual([3, 1, 2])
    expect(up.request).toEqual({ id: 3, newKeyWillBe: 'less', target: { id: 1, key: 'a0' } })
  })

  it('returns null for a no-op or out-of-range move and leaves the input untouched', () => {
    expect(reorder(list, 0, -1)).toBeNull()
    expect(reorder(list, 2, 3)).toBeNull()
    expect(reorder(list, 1, 1)).toBeNull()
    expect(ids(list)).toEqual([1, 2, 3])
  })

  it('returns null when the moved or target item is gone from a refreshed list (findIndex → -1)', () => {
    // Retry after Payload's "initial migration": a vanished item must abort, not resend a stale request.
    expect(reorder(list, -1, 1)).toBeNull()
    expect(reorder(list, 1, -1)).toBeNull()
  })
})

describe('reorder to the ends (Galeri "En başa" / "En sona")', () => {
  const list = [
    { id: 1, _media_media_order: 'a0' },
    { id: 2, _media_media_order: 'a1' },
    { id: 3, _media_media_order: 'a2' },
  ]
  it('moves the last item before the first, and the first item after the last', () => {
    expect(reorder(list, 2, 0)!.next.map((d) => d.id)).toEqual([3, 1, 2])
    expect(reorder(list, 0, 2)!.next.map((d) => d.id)).toEqual([2, 3, 1])
  })
  it('is a no-op for "En başa" on the first item', () => {
    expect(reorder(list, 0, 0)).toBeNull()
  })
})

describe('aiReview (#192: what the Galeri card shows about the AI suggestion before "Onayla")', () => {
  const TAGS: TagRef[] = [
    { id: 1, axis: 'type', slug: 'deck', name: 'Deck' },
    { id: 2, axis: 'setting', slug: 'bahce', name: 'Bahçe' },
    { id: 3, axis: 'wood', slug: 'iroko', name: 'İroko' },
    { id: 4, axis: 'stage', slug: 'detay', name: 'Detay' },
  ]
  const suggestion = (over: object = {}) => ({
    promptVersion: 'tagImage@4',
    tags: { type: ['Deck'], setting: ['bahçe'], wood: ['iroko'], finish: [], stage: ['detail'] },
    categoryAgrees: true,
    confidence: 0.9,
    ...over,
  })

  it('shows confidence, category match and the tags Onayla will attach, by name, in approval order', () => {
    expect(aiReview({ aiSuggestion: suggestion(), tags: [] }, TAGS)).toEqual({ confidence: 0.9, categoryAgrees: true, doubtful: false, addTags: ['Deck', 'Bahçe', 'İroko', 'Detay'] })
  })

  it('leaves out tags the photo already has (ids or populated)', () => {
    expect(aiReview({ aiSuggestion: suggestion(), tags: [2, { id: 1 }] }, TAGS)?.addTags).toEqual(['İroko', 'Detay'])
  })

  it('flags a confidence under 0.5 or a category mismatch; exactly 0.5 is not flagged', () => {
    expect(aiReview({ aiSuggestion: suggestion({ confidence: 0.49 }) }, TAGS)?.doubtful).toBe(true)
    expect(aiReview({ aiSuggestion: suggestion({ confidence: 0.5 }) }, TAGS)?.doubtful).toBe(false)
    expect(aiReview({ aiSuggestion: suggestion({ categoryAgrees: false }) }, TAGS)?.doubtful).toBe(true)
  })

  it('shows only what the suggestion really has; no suggestion → nothing', () => {
    expect(aiReview({ aiSuggestion: { promptVersion: 'tagImage@1', tags: { type: ['Deck'] } } }, TAGS)).toEqual({ doubtful: false, addTags: [] })
    expect(aiReview({ aiSuggestion: { confidence: '0.2', categoryAgrees: 'no' } }, TAGS)).toEqual({ doubtful: false, addTags: [] })
    expect(aiReview({ aiSuggestion: null }, TAGS)).toBeNull()
    expect(aiReview({}, TAGS)).toBeNull()
  })
})

describe('localesStatus (#203: the Galeri card line about the other languages)', () => {
  it('a photo whose TR text changed and whose job has not run yet is being translated', () => {
    expect(localesStatus({ pending: ['alt'], stale: { de: 'edited' } })).toEqual({ tone: 'busy', label: 'TR değişti, çeviriliyor…' })
  })
  it('names the hand-edited locales that may be out of date, in site order', () => {
    expect(localesStatus({ stale: { ar: 'edited', de: 'edited' } })).toEqual({ tone: 'wait', label: 'Elle düzenlendi, güncel olmayabilir: DE, AR' })
  })
  it('names the locales that were not translated (budget, model error, AI off)', () => {
    expect(localesStatus({ stale: { en: 'failed', de: 'edited' } })).toEqual({
      tone: 'wait',
      label: 'Elle düzenlendi, güncel olmayabilir: DE · Çevrilemedi, eski olabilir: EN',
    })
  })
  it('nothing pending or stale (or no record at all) is up to date', () => {
    expect(localesStatus(null)).toEqual({ tone: 'ok', label: 'Diller: güncel' })
    expect(localesStatus({ prov: {} })).toEqual({ tone: 'ok', label: 'Diller: güncel' })
  })
})

describe('mediaWhere (#284: Fotoğraflar filters → Payload where)', () => {
  // Expected values written from the issue: Kategorisiz = category exists:false; search = title or tarif (alt).
  const pending = { or: [{ status: { equals: 'pending' } }, { status: { exists: false } }] }

  it('Tümü with nothing else matches every photo', () => {
    expect(mediaWhere({ filter: 'all' })).toEqual({})
  })

  it('Kategorisiz is category exists:false', () => {
    expect(mediaWhere({ filter: 'uncategorized' })).toEqual({ and: [{ category: { exists: false } }] })
  })

  it('Onay bekleyen also matches a photo with no status (the field default is pending)', () => {
    expect(mediaWhere({ filter: 'pending' })).toEqual({ and: [pending] })
  })

  it('Sitede and Gizli match their status', () => {
    expect(mediaWhere({ filter: 'approved' })).toEqual({ and: [{ status: { equals: 'approved' } }] })
    expect(mediaWhere({ filter: 'hidden' })).toEqual({ and: [{ status: { equals: 'hidden' } }] })
  })

  it('a category narrows the status filter', () => {
    expect(mediaWhere({ filter: 'pending', category: 7 })).toEqual({ and: [pending, { category: { equals: 7 } }] })
  })

  it('Kategorisiz ignores a chosen category (the two cannot both hold)', () => {
    expect(mediaWhere({ filter: 'uncategorized', category: 7 })).toEqual({ and: [{ category: { exists: false } }] })
  })

  it('a search looks in the title and the tarif (alt), trimmed; a blank search adds nothing', () => {
    expect(mediaWhere({ filter: 'all', q: '  deck bebek ' })).toEqual({ and: [{ or: [{ title: { like: 'deck bebek' } }, { alt: { like: 'deck bebek' } }] }] })
    expect(mediaWhere({ filter: 'all', q: '   ' })).toEqual({})
  })

  it('#286: Çöp kutusu is deletedAt exists:true (the request also sends trash=true), with category and search', () => {
    expect(mediaWhere({ filter: 'trash' })).toEqual({ and: [{ deletedAt: { exists: true } }] })
    expect(mediaWhere({ filter: 'trash', category: 7, q: 'deck' })).toEqual({
      and: [{ deletedAt: { exists: true } }, { category: { equals: 7 } }, { or: [{ title: { like: 'deck' } }, { alt: { like: 'deck' } }] }],
    })
  })

  it('"Daha fazla göster" leaves out the photos already on screen', () => {
    expect(mediaWhere({ filter: 'all', exclude: [3, 9] })).toEqual({ and: [{ id: { not_in: '3,9' } }] })
    expect(mediaWhere({ filter: 'all', exclude: [] })).toEqual({})
  })
})

describe('whereParams (Payload REST bracket notation)', () => {
  it('flattens nested objects and arrays into where[...] keys, URL-encoded', () => {
    const where: Where = { and: [{ category: { exists: false } }, { or: [{ title: { like: 'çam & iroko' } }] }, { id: { not_in: [3, 9] } }] }
    expect([...new URLSearchParams(whereParams(where))]).toEqual([
      ['where[and][0][category][exists]', 'false'],
      ['where[and][1][or][0][title][like]', 'çam & iroko'],
      ['where[and][2][id][not_in][0]', '3'],
      ['where[and][2][id][not_in][1]', '9'],
    ])
    expect(whereParams(where)).toContain('%C3%A7am+%26+iroko')
  })

  it('an empty where gives no parameters', () => {
    expect(whereParams({})).toBe('')
  })
})

describe('openingFilter + PAGE_SIZE (#284, karar 91)', () => {
  it('opens on Onay bekleyen when anything waits, else on Tümü', () => {
    expect(openingFilter(1)).toBe('pending')
    expect(openingFilter(0)).toBe('all')
  })

  it('shows 48 photos per page (surface brief §2)', () => {
    expect(PAGE_SIZE).toBe(48)
  })
})

describe('stillQueued (#287: job reads kept across a full grid load)', () => {
  it('drops "no job" reads so a retried card falls back to the 15-minute clock, keeps "queued" ones so polling goes on', () => {
    expect(stillQueued({ 1: false, 2: true, 3: false, 4: true })).toEqual({ 2: true, 4: true })
  })

  it('a card with a stale "no job" read shows Yapay zekâ hazırlıyor again after the reload, not Hazırlanamadı', () => {
    const fresh = { status: 'pending' as const, updatedAt: '2026-11-30T10:00:00.000Z' }
    const now = Date.parse('2026-11-30T10:01:00.000Z')
    expect(mediaBadge(fresh, now, true, stillQueued({ 7: false })[7]).tone).toBe('busy')
  })
})

describe('trashLabel (#286: "N gün sonra silinecek", decision 69: 7 days from the server-written deletedAt)', () => {
  // Hand-computed from a trash time of 2026-11-30 09:15 UTC; the purge deletes at 2026-12-07 09:15 UTC.
  const at = '2026-11-30T09:15:00.000Z'
  const ms = (iso: string) => Date.parse(iso)

  it('counts whole days left, rounded up', () => {
    expect(trashLabel(at, ms(at))).toBe('7 gün sonra silinecek')
    expect(trashLabel(at, ms('2026-12-01T09:15:00.000Z'))).toBe('6 gün sonra silinecek')
    expect(trashLabel(at, ms('2026-12-01T09:15:00.001Z'))).toBe('6 gün sonra silinecek')
    expect(trashLabel(at, ms('2026-12-06T09:15:00.000Z'))).toBe('1 gün sonra silinecek')
    expect(trashLabel(at, ms('2026-12-07T09:14:00.000Z'))).toBe('1 gün sonra silinecek')
  })

  it('never more than 7: a page clock a little behind the server (it ticks once a minute) still says 7', () => {
    expect(trashLabel(at, ms('2026-11-30T09:14:30.000Z'))).toBe('7 gün sonra silinecek')
  })

  it('says "Bugün silinecek" once the 7 days are over and the purge has not run yet', () => {
    expect(trashLabel(at, ms('2026-12-07T09:15:00.000Z'))).toBe('Bugün silinecek')
    expect(trashLabel(at, ms('2026-12-09T00:00:00.000Z'))).toBe('Bugün silinecek')
  })

  it('a missing or broken deletedAt renders nothing', () => {
    expect(trashLabel(null, ms(at))).toBe('')
    expect(trashLabel('x', ms(at))).toBe('')
  })
})

describe('whereUsedLines (#286: "Bu fotoğraf şu sayfalarda kullanılıyor" rows from GET /api/media/:id/where-used)', () => {
  it('one line per page, in Turkish; its own category gallery is a line of its own; globals have no title', () => {
    const uses = [
      { collection: 'categories', id: 3, title: 'Deck', field: 'cover' },
      { collection: 'categories', id: 3, title: 'Deck', field: 'seo.ogImage' },
      { collection: 'categories', id: 3, title: 'Deck', field: 'media.category' },
      { collection: 'projects', id: 5, title: 'Bebek terası', field: 'gallery' },
      { collection: 'guides', id: 8, title: 'Iroko mu çam mı?', field: 'body' },
      { collection: 'pages', id: 2, title: 'Hakkımızda', field: 'body' },
      { collection: 'regions', id: 4, title: 'Sarıyer', field: 'body' },
      { collection: 'references', id: 6, title: 'Otel', field: 'logo' },
      { collection: 'homepage', id: 'homepage', title: 'Ana Sayfa', field: 'layout.slides' },
      { collection: 'homepage', id: 'homepage', title: 'Ana Sayfa', field: 'layout.image' },
      { collection: 'siteSettings', id: 'siteSettings', title: 'Site Bilgileri', field: 'defaultOgImage' },
    ]
    expect(whereUsedLines(uses)).toEqual([
      'Kategori: Deck',
      'Kategori galerisi: Deck',
      'Proje: Bebek terası',
      'Rehber yazısı: Iroko mu çam mı?',
      'Sayfa: Hakkımızda',
      'Bölge: Sarıyer',
      'Referans: Otel',
      'Ana sayfa',
      'Site bilgileri (paylaşım görseli)',
    ])
  })

  it('an untitled document still gets a line', () => {
    expect(whereUsedLines([{ collection: 'projects', id: 9, title: '', field: 'cover' }])).toEqual(['Proje: #9'])
  })
})

describe('tagGroups (#289: the edit panel lists tags under their axis)', () => {
  const tags: TagRef[] = [
    { id: 1, axis: 'wood', slug: 'tik', name: 'Tik' },
    { id: 2, axis: 'type', slug: 'pergola', name: 'Pergola' },
    { id: 3, axis: 'wood', slug: 'cam', name: 'Çam' },
    { id: 4, axis: 'type', slug: 'deck', name: 'Deck' },
    { id: 5, axis: 'stage', slug: 'detay', name: 'Detay' },
  ]

  it('follows the Tags axis order and labels, names sorted the Turkish way, empty axes left out', () => {
    expect(tagGroups(tags)).toEqual([
      { axis: 'type', label: 'Ürün türü', tags: [tags[3], tags[1]] },
      { axis: 'wood', label: 'Ahşap türü', tags: [tags[2], tags[0]] },
      { axis: 'stage', label: 'Aşama', tags: [tags[4]] },
    ])
  })
})

describe('editChanges (#289: the edit panel saves only what the editor changed)', () => {
  const before: Record<string, unknown> = { title: '', alt: '', category: 3, tags: [1, 2], status: 'pending' }

  it('keeps only the changed keys; an empty title left alone is not sent, so an AI text written meanwhile survives', () => {
    expect(editChanges(before, { ...before, category: 4, tags: [2, 1, 5] })).toEqual({ category: 4, tags: [2, 1, 5] })
  })

  it('an unchanged form saves nothing', () => {
    expect(editChanges(before, { ...before, tags: [1, 2] })).toEqual({})
  })

  it('a cleared value is sent', () => {
    expect(editChanges(before, { ...before, category: null })).toEqual({ category: null })
  })
})

describe('filterFromParam (#291: ?durum= deep link into Fotoğraflar)', () => {
  it('reads the Turkish pill names', () => {
    expect(['tumu', 'onay-bekleyen', 'sitede', 'gizli', 'kategorisiz', 'cop'].map(filterFromParam)).toEqual(['all', 'pending', 'approved', 'hidden', 'uncategorized', 'trash'])
  })

  it('ignores anything else, including the internal names and repeated params', () => {
    expect(filterFromParam('pending')).toBeUndefined()
    expect(filterFromParam('__proto__')).toBeUndefined()
    expect(filterFromParam(undefined)).toBeUndefined()
    expect(filterFromParam(['sitede', 'gizli'])).toBeUndefined()
  })

  it('names each filter back with its param', () => {
    expect(FILTER_PARAM.pending).toBe('onay-bekleyen')
  })
})
