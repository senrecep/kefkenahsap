// #281 (decision 69): categories and tags go to the trash. Tags have no drafts and use Payload's own trash path (like
// media). Categories have drafts, so Payload's trash PATCH would copy the pending EN AI draft into the main row and drop
// the category off the site (spike #275 §2): the editor trashes through the column-only seam (decision 92) and Payload's
// own Delete/Restore stay with the admin (decision 93).
import { sql, type PostgresAdapter } from '@payloadcms/db-postgres'
import { createLocalReq, getPayload, handleEndpoints, type Payload } from 'payload'
import sharp from 'sharp'
import { createFakeDateTimeProvider } from 'tsentials/time'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { getCategory, categorySlugExists } from '@/lib/data/categories'
import { getGalleryTags, resolveGalleryFilter } from '@/lib/data/gallery'
import { getGuide } from '@/lib/data/guides'
import { getServicesAllLocales } from '@/lib/data/seo'
import { getNavCategories } from '@/lib/data/site'
import { searchSite } from '@/lib/search/search'
import { moveToTrash } from '@/lib/trash/move'
import config from '@/payload.config'

// No Next runtime here: the page loaders' unstable_cache runs its function directly (the DB stays real).
vi.mock('next/cache', async (orig) => ({ ...(await orig<typeof import('next/cache')>()), unstable_cache: (fn: () => unknown) => fn }))

let payload: Payload
const stamp = Date.now()
const created: { collection: 'categories' | 'tags' | 'media' | 'guides' | 'users'; id: number }[] = []
const tokens: Record<'admin' | 'editor', string> = { admin: '', editor: '' }

const rest = async (who: 'admin' | 'editor' | null, method: string, url: string, body?: unknown) => {
  const res = await handleEndpoints({
    config,
    request: new Request(`http://localhost:3000/api${url}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      headers: { 'Content-Type': 'application/json', ...(who ? { Authorization: `JWT ${tokens[who]}` } : {}) },
    }),
  })
  return { status: res.status, json: (await res.json()) as Record<string, unknown> }
}

let n = 0
async function category(over: Record<string, unknown> = {}) {
  const k = `${stamp}-${++n}`
  const doc = await payload.create({ collection: 'categories', locale: 'tr', data: { name: `Çöp kategori ${k}`, slug: `cop-kategori-${k}`, _status: 'published', ...over } as never, context: { skipAi: true } })
  created.push({ collection: 'categories', id: doc.id })
  return doc
}
async function tag(over: Record<string, unknown> = {}) {
  const k = `${stamp}-${++n}`
  const doc = await payload.create({ collection: 'tags', locale: 'tr', data: { name: `Çöp etiket ${k}`, slug: `cop-etiket-${k}`, axis: 'wood', ...over } as never })
  created.push({ collection: 'tags', id: doc.id })
  return doc
}
async function photo(over: Record<string, unknown> = {}) {
  const k = `int-taxtrash-${stamp}-${++n}`
  const data = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 90, g: 80, b: 60 } } }).webp().toBuffer()
  const doc = await payload.create({
    collection: 'media',
    locale: 'tr',
    data: { seoFilename: k, title: `Çöp ${k}`, alt: `Ahşap ${k}`, status: 'approved', ...over } as never,
    file: { data, mimetype: 'image/webp', name: `${k}.webp`, size: data.length },
    context: { skipAi: true },
  })
  created.push({ collection: 'media', id: doc.id })
  return doc
}
const trashCategory = async (id: number) => {
  const r = await moveToTrash({ req: await createLocalReq({}, payload), collection: 'categories', id })
  if (!r.ok) throw new Error(JSON.stringify(r.errors))
}
const trashTag = (id: number) => payload.update({ collection: 'tags', id, data: { deletedAt: new Date().toISOString() } as never })
const rows = async (q: ReturnType<typeof sql>) => ((await (payload.db as unknown as PostgresAdapter).drizzle.execute(q)) as unknown as { rows: Record<string, unknown>[] }).rows
/** Every stored row of the category: main row, locales, FAQ, and each version with its locales and FAQ. */
const snapshot = async (id: number) => ({
  main: await rows(sql`select row_to_json(c) r from categories c where c.id = ${id}`),
  locales: await rows(sql`select row_to_json(l) r from categories_locales l where l._parent_id = ${id} order by l._locale`),
  faq: await rows(sql`select row_to_json(f) r from categories_faq f where f._parent_id = ${id} order by f._locale, f._order`),
  versions: await rows(sql`select row_to_json(v) r from _categories_v v where v.parent_id = ${id} order by v.id`),
  versionLocales: await rows(sql`select row_to_json(l) r from _categories_v_locales l join _categories_v v on v.id = l._parent_id where v.parent_id = ${id} order by l._parent_id, l._locale`),
  versionFaq: await rows(sql`select row_to_json(f) r from _categories_v_version_faq f join _categories_v v on v.id = f._parent_id where v.parent_id = ${id} order by f._parent_id, f._locale, f._order`),
})
/** A full category: localized text, rich text, FAQ, cover and price guide (what a partial write could drop). */
const fullCategory = async () => {
  const cover = await photo()
  const body = (text: string) => ({ root: { type: 'root', version: 1, direction: null, format: '', indent: 0, children: [{ type: 'paragraph', version: 1, direction: null, format: '', indent: 0, textFormat: 0, children: [{ type: 'text', version: 1, text, format: 0, detail: 0, mode: 'normal', style: '' }] }] } })
  const c = await category({
    shortDesc: 'Kısa açıklama',
    body: body('Uzun açıklama'),
    faq: [{ q: 'Soru 1?', a: 'Cevap 1.' }, { q: 'Soru 2?', a: 'Cevap 2.' }],
    cover: cover.id,
    priceGuide: { min: 100, max: 200, unit: 'm2', currency: 'TRY', note: 'Not' },
  })
  await payload.update({
    collection: 'categories',
    id: c.id,
    locale: 'en',
    draft: true,
    data: { name: `[EN] draft ${c.id}`, shortDesc: '[EN] short', body: body('[EN] body') as never, faq: [{ q: '[EN] Q?', a: '[EN] A.' }] },
    context: { skipAi: true },
  })
  return c
}
const withoutUpdatedAt = (s: Awaited<ReturnType<typeof snapshot>>) =>
  JSON.parse(JSON.stringify(s, (k, v: unknown) => (k === 'updated_at' ? undefined : v))) as unknown
const restoreColumns = async (id: number) => {
  await payload.db.updateOne({ collection: 'categories', id, data: { deletedAt: null } })
  const [latest] = (await payload.db.findVersions({ collection: 'categories', where: { and: [{ parent: { equals: id } }, { latest: { equals: true } }] }, limit: 1, pagination: false })).docs
  await payload.db.updateVersion({ collection: 'categories', id: latest!.id, versionData: { version: { deletedAt: null } } as never })
}
const exists = async (collection: 'categories' | 'tags', id: number) => (await payload.count({ collection, where: { id: { equals: id } }, trash: true })).totalDocs === 1

beforeAll(async () => {
  payload = await getPayload({ config: await config })
  for (const role of ['admin', 'editor'] as const) {
    const email = `taxtrash-${role}-${stamp}@example.test`
    const password = `P-${stamp}-${role}`
    created.push({ collection: 'users', id: (await payload.create({ collection: 'users', data: { email, password, role } as never })).id })
    tokens[role] = (await payload.login({ collection: 'users', data: { email, password } })).token!
  }
})
afterAll(async () => {
  for (const { collection, id } of created.reverse()) await payload.delete({ collection, id, trash: true } as never).catch(() => {})
})

describe('category trash seam (decision 92: only the deleted_at columns change)', () => {
  it('a published category with a pending EN draft keeps every row (status, locales, FAQ, cover, draft); restore gives back the same rows', async () => {
    const c = await fullCategory()
    const before = await snapshot(c.id)

    await trashCategory(c.id)
    const trashed = await snapshot(c.id)
    expect((trashed.main[0]!.r as { deleted_at: unknown }).deleted_at).toBeTruthy()
    expect(trashed.versions.map((v) => v.r as { latest: boolean; version_deleted_at: unknown }).filter((v) => v.latest).every((v) => v.version_deleted_at)).toBe(true)
    // Payload's admin list (draft: true) and public reads skip it; the trash view finds it.
    expect((await payload.find({ collection: 'categories', where: { id: { equals: c.id } }, depth: 0 })).totalDocs).toBe(0)
    expect((await payload.find({ collection: 'categories', draft: true, where: { id: { equals: c.id } }, depth: 0 })).totalDocs).toBe(0)
    expect((await payload.find({ collection: 'categories', draft: true, trash: true, where: { and: [{ id: { equals: c.id } }, { deletedAt: { exists: true } }] }, depth: 0 })).totalDocs).toBe(1)

    // The restore half is #283's; writing the columns back to null must give back exactly the old rows (the adapter
    // stamps updated_at on every write; nothing else may move).
    await restoreColumns(c.id)
    expect(withoutUpdatedAt(await snapshot(c.id))).toEqual(withoutUpdatedAt(before))
  })

  it('writes the server time; a second trash keeps the first time', async () => {
    const c = await category()
    const req = await createLocalReq({}, payload)
    const first = await moveToTrash({ req, collection: 'categories', id: c.id, clock: createFakeDateTimeProvider(new Date('2026-11-30T09:15:00.000Z')) })
    expect(first).toMatchObject({ ok: true, value: { deletedAt: '2026-11-30T09:15:00.000Z' } })
    const again = await moveToTrash({ req, collection: 'categories', id: c.id, clock: createFakeDateTimeProvider(new Date('2026-12-02T00:00:00.000Z')) })
    expect(again).toMatchObject({ ok: true, value: { deletedAt: '2026-11-30T09:15:00.000Z' } })
    expect((await payload.findByID({ collection: 'categories', id: c.id, trash: true, depth: 0 })).deletedAt).toBe('2026-11-30T09:15:00.000Z')
  })

  it('an unknown id is Trash.NotFound', async () => {
    const r = await moveToTrash({ req: await createLocalReq({}, payload), collection: 'categories', id: 2_000_000_000 })
    expect(r.ok).toBe(false)
    expect(!r.ok && r.errors[0]!.code).toBe('Trash.NotFound')
  })
})

describe('category endpoints and access (decisions 86, 93)', () => {
  it('editor: POST /trash 200 through the seam; Payload trash PATCH and DELETE 403; admin: DELETE 200', async () => {
    const c = await category()
    expect((await rest('editor', 'PATCH', `/categories/${c.id}`, { deletedAt: new Date().toISOString() })).status).toBe(403)
    expect((await rest('editor', 'DELETE', `/categories/${c.id}`)).status).toBe(403)
    expect(await exists('categories', c.id)).toBe(true)

    const res = await rest('editor', 'POST', `/categories/${c.id}/trash`)
    expect(res.status).toBe(200)
    expect((await payload.findByID({ collection: 'categories', id: c.id, trash: true, depth: 0 })).deletedAt).toBeTruthy()

    expect((await rest('editor', 'DELETE', `/categories/${c.id}?trash=true`)).status).toBe(403)
    expect(await exists('categories', c.id)).toBe(true)
    expect((await rest('admin', 'DELETE', `/categories/${c.id}?trash=true`)).status).toBe(200)
    expect(await exists('categories', c.id)).toBe(false)
  })

  it("editor: Payload's Restore (as draft by default) is refused and changes nothing; the admin's still works", async () => {
    const c = await fullCategory()
    await trashCategory(c.id)
    const trashed = await snapshot(c.id)
    const restoreUrl = `/categories?trash=true&where[and][0][id][equals]=${c.id}&where[and][1][deletedAt][exists]=true`
    const refused = await rest('editor', 'PATCH', restoreUrl, { deletedAt: null, _status: 'draft' })
    expect(JSON.stringify(refused.json)).toContain('Bu kaydı çöp kutusundan şimdilik yalnızca yönetici geri yükleyebilir.')
    expect(withoutUpdatedAt(await snapshot(c.id))).toEqual(withoutUpdatedAt(trashed))
    expect((await rest('editor', 'PATCH', `/categories/${c.id}?trash=true`, { deletedAt: null })).status).toBe(403)
    expect(withoutUpdatedAt(await snapshot(c.id))).toEqual(withoutUpdatedAt(trashed))

    expect((await rest('admin', 'PATCH', restoreUrl, { deletedAt: null, _status: 'draft' })).status).toBe(200)
    expect((await payload.findByID({ collection: 'categories', id: c.id, draft: true, depth: 0 })).deletedAt ?? null).toBeNull()
  })

  it('anonymous: 401 on both; an unknown id 404', async () => {
    const c = await category()
    expect((await rest(null, 'GET', `/categories/${c.id}/trash`)).status).toBe(401)
    expect((await rest(null, 'POST', `/categories/${c.id}/trash`)).status).toBe(401)
    expect(await exists('categories', c.id)).toBe(true)
    expect((await rest('editor', 'POST', `/categories/2000000000/trash`)).status).toBe(404)
  })

  it('admin: Payload trash PATCH still works and stores the server time, not the backdated client value', async () => {
    const c = await category()
    const now = new Date('2026-11-30T09:15:00.000Z')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
    try {
      expect((await rest('admin', 'PATCH', `/categories/${c.id}`, { deletedAt: '2020-01-01T00:00:00.000Z' })).status).toBe(200)
    } finally {
      vi.useRealTimers()
    }
    expect((await payload.findByID({ collection: 'categories', id: c.id, trash: true, depth: 0 })).deletedAt).toBe(now.toISOString())
  })
})

describe('category trash warnings', () => {
  it('GET /trash names the photo count of a category with photos', async () => {
    const c = await category()
    await photo({ category: c.id })
    await photo({ category: c.id, status: 'pending' })
    const res = await rest('editor', 'GET', `/categories/${c.id}/trash`)
    expect(res.status).toBe(200)
    expect(res.json.warnings).toEqual(['Bu kategoride 2 fotoğraf var; kategorisiz kalırlar.'])
  })

  it('an empty category: no warning; a legacy redirect target: the old-site warning', async () => {
    const plain = await category()
    expect((await rest('editor', 'GET', `/categories/${plain.id}/trash`)).json.warnings).toEqual([])
    // /deck-ve-zeminler/ on the old site 301s to /tr/deck-ve-zeminler (docs/legacy/wp-pages.json). The seed category may
    // already hold the slug in this DB; it is the one the warning is about either way.
    const own = (await payload.find({ collection: 'categories', locale: 'tr', draft: true, trash: true, where: { slug: { equals: 'deck-ve-zeminler' } }, limit: 1, depth: 0 })).docs[0]
    const deck = own ?? (await category({ slug: 'deck-ve-zeminler' }))
    const warnings = (await rest('editor', 'GET', `/categories/${deck.id}/trash`)).json.warnings as string[]
    expect(warnings).toContain('Eski sitedeki bu sayfanın adresi buraya yönleniyor; kategori çöp kutusundayken o adres “Sayfa bulunamadı” gösterir.')
  })

  it('POST /trash returns the same warnings', async () => {
    const c = await category()
    await photo({ category: c.id })
    expect((await rest('editor', 'POST', `/categories/${c.id}/trash`)).json.warnings).toEqual(['Bu kategoride 1 fotoğraf var; kategorisiz kalırlar.'])
  })
})

describe('a trashed category is off the public site', () => {
  it('page 404 (no loader finds it), nav, sitemap/llms services and search leave it out', async () => {
    const word = `kqzvb${stamp}`
    const c = await category({ name: `Kategori ${word}` })
    const slug = c.slug!
    expect(await getCategory('tr', slug, 10)).not.toBeNull()
    await trashCategory(c.id)

    expect(await getCategory('tr', slug, 10)).toBeNull()
    expect(await categorySlugExists('tr', slug)).toBe(false)
    expect((await getNavCategories('tr')).map((x) => x.id)).not.toContain(c.id)
    expect((await getServicesAllLocales()).map((x) => (x as unknown as { id: number }).id)).not.toContain(c.id)
    const r = await searchSite(payload, word, 'tr')
    if (!r.ok) throw new Error(JSON.stringify(r.errors))
    expect(r.value.categories.map((x) => x.id)).not.toContain(c.id)
  })

  it('search: a trashed category or tag never takes a slot of the limit', async () => {
    const word = `xvqjr${stamp}`
    // Same text: equal scores, ties broken by id, so the trashed (lowest id) would take a slot if filtered after LIMIT.
    const [a, b, c] = [await category({ name: word }), await category({ name: word }), await category({ name: word })]
    const [ta, tb, tc] = [await tag({ name: word }), await tag({ name: word, slug: `${word}-2` }), await tag({ name: word, slug: `${word}-3` })]
    await trashCategory(a.id)
    await trashTag(ta.id)
    const r = await searchSite(payload, word, 'tr', { limit: 2 })
    if (!r.ok) throw new Error(JSON.stringify(r.errors))
    expect(r.value.categories.map((d) => d.id).sort()).toEqual([b.id, c.id].sort())
    expect(r.value.tags.map((d) => d.id).sort()).toEqual([tb.id, tc.id].sort())
  })

  it("a guide whose related category is in the trash still renders, without it", async () => {
    const [live, gone] = [await category(), await category()]
    const slug = `cop-rehber-${stamp}`
    const g = await payload.create({ collection: 'guides', locale: 'tr', data: { title: `Çöp rehber ${stamp}`, slug, _status: 'published', relatedCategories: [gone.id, live.id] } as never, context: { skipAi: true } })
    created.push({ collection: 'guides', id: g.id })
    await trashCategory(gone.id)
    const data = await getGuide('tr', slug)
    expect(data!.categories.map((x) => x.id)).toEqual([live.id])
  })
})

describe('tags (no drafts: Payload trash path, like media)', () => {
  it('editor: PATCH deletedAt 200, DELETE 403; admin: DELETE 200', async () => {
    const t = await tag()
    expect((await rest('editor', 'PATCH', `/tags/${t.id}`, { deletedAt: new Date().toISOString() })).status).toBe(200)
    expect((await payload.findByID({ collection: 'tags', id: t.id, trash: true, depth: 0 })).deletedAt).toBeTruthy()
    expect((await rest('editor', 'DELETE', `/tags/${t.id}?trash=true`)).status).toBe(403)
    expect(await exists('tags', t.id)).toBe(true)
    expect((await rest('admin', 'DELETE', `/tags/${t.id}?trash=true`)).status).toBe(200)
    expect(await exists('tags', t.id)).toBe(false)
  })

  it('a backdated deletedAt from the client is ignored; the server time is stored', async () => {
    const t = await tag()
    const now = new Date('2026-11-30T09:15:00.000Z')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
    try {
      expect((await rest('editor', 'PATCH', `/tags/${t.id}`, { deletedAt: '2020-01-01T00:00:00.000Z' })).status).toBe(200)
    } finally {
      vi.useRealTimers()
    }
    expect((await payload.findByID({ collection: 'tags', id: t.id, trash: true, depth: 0 })).deletedAt).toBe(now.toISOString())
  })

  it('a trashed tag leaves the gallery chips, search and the photo page tag list', async () => {
    const word = `wqpzx${stamp}`
    const t = await tag({ name: `Etiket ${word}` })
    const m = await photo({ tags: [t.id] })
    await trashTag(t.id)
    expect((await getGalleryTags('tr')).map((x) => x.id)).not.toContain(t.id)
    // Its gallery page (?etiket=) is an unknown filter, which the page answers with 404 (galeri/view.tsx).
    expect((await resolveGalleryFilter('tr', { tag: t.slug!, page: 1 })).unknown).toBe(true)
    const r = await searchSite(payload, word, 'tr')
    if (!r.ok) throw new Error(JSON.stringify(r.errors))
    expect(r.value.tags.map((x) => x.id)).not.toContain(t.id)
    // The photo itself stays; its populated tags skip the trashed one.
    const doc = await payload.findByID({ collection: 'media', id: m.id, depth: 1, overrideAccess: false })
    expect((doc.tags ?? []).filter((x) => x && typeof x === 'object')).toEqual([])
  })
})
