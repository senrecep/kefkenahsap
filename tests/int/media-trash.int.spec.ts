// #277: photos go to the trash (decision 69). Payload's own trash path stays open on media (no drafts, decision 93);
// these pin what that path must do: hidden from every read, staff may trash, only admins delete for good, server time,
// public raw-SQL readers (sitemap, search) and the gallery skip trashed photos, AI jobs end quietly.
import { getPayload, handleEndpoints, createLocalReq, type Payload } from 'payload'
import sharp from 'sharp'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { tagImageTask } from '@/jobs/tagImage'
import { seoRenameTask } from '@/jobs/seoRename'
import { translateMediaTask } from '@/jobs/translateMedia'
import { getCategory } from '@/lib/data/categories'
import { getGalleryPage } from '@/lib/data/gallery'
import { getProject } from '@/lib/data/projects'
import { loadSitemapPhotoDocs } from '@/lib/data/seo'
import { START_CURSOR_ID } from '@/lib/gallery/query'
import { searchSite } from '@/lib/search/search'
import config from '@/payload.config'

// No Next runtime here: the page loaders' unstable_cache runs its function directly (the DB stays real).
vi.mock('next/cache', async (orig) => ({ ...(await orig<typeof import('next/cache')>()), unstable_cache: (fn: () => unknown) => fn }))

let payload: Payload
const stamp = Date.now()
const mediaIds: number[] = []
const userIds: number[] = []
const otherIds: { collection: 'categories' | 'projects'; id: number }[] = []
const tokens: Record<'admin' | 'editor', string> = { admin: '', editor: '' }

const rest = async (who: 'admin' | 'editor' | 'anon', method: string, url: string, body?: unknown) => {
  const res = await handleEndpoints({
    config,
    request: new Request(`http://localhost:3000/api${url}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      headers: { 'Content-Type': 'application/json', ...(who === 'anon' ? {} : { Authorization: `JWT ${tokens[who]}` }) },
    }),
  })
  return { status: res.status, json: (await res.json()) as Record<string, unknown> }
}

let n = 0
async function photo(over: Record<string, unknown> = {}) {
  const k = `int-trash-${stamp}-${++n}`
  const data = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 90, g: 80, b: 60 } } }).webp().toBuffer()
  const doc = await payload.create({
    collection: 'media',
    locale: 'tr',
    data: { seoFilename: k, title: `Çöp ${k}`, alt: `Ahşap deck ${k}`, status: 'approved', ...over } as never,
    file: { data, mimetype: 'image/webp', name: `${k}.webp`, size: data.length },
    context: { skipAi: true },
  })
  mediaIds.push(doc.id)
  return doc
}
const trash = (id: number) => payload.update({ collection: 'media', id, data: { deletedAt: new Date().toISOString() } as never, context: { skipAi: true } })

beforeAll(async () => {
  payload = await getPayload({ config: await config })
  for (const role of ['admin', 'editor'] as const) {
    const email = `trash-${role}-${stamp}@example.test`
    const password = `P-${stamp}-${role}`
    userIds.push((await payload.create({ collection: 'users', data: { email, password, role } as never })).id)
    tokens[role] = (await payload.login({ collection: 'users', data: { email, password } })).token!
  }
})
afterEach(() => {
  vi.useRealTimers()
})
afterAll(async () => {
  for (const id of mediaIds) await payload.delete({ collection: 'media', id, trash: true }).catch(() => {})
  for (const { collection, id } of otherIds) await payload.delete({ collection, id }).catch(() => {})
  for (const id of userIds) await payload.delete({ collection: 'users', id }).catch(() => {})
})

describe('reads', () => {
  it('a trashed photo is gone from find/findByID/count (Local and REST) and back with trash: true', async () => {
    const m = await photo()
    await trash(m.id)
    const where = { id: { equals: m.id } }

    expect((await payload.find({ collection: 'media', where, depth: 0 })).totalDocs).toBe(0)
    expect((await payload.count({ collection: 'media', where })).totalDocs).toBe(0)
    await expect(payload.findByID({ collection: 'media', id: m.id, depth: 0 })).rejects.toMatchObject({ status: 404 })
    expect((await payload.find({ collection: 'media', where, depth: 0, trash: true })).totalDocs).toBe(1)
    expect((await payload.count({ collection: 'media', where, trash: true })).totalDocs).toBe(1)
    expect((await payload.findByID({ collection: 'media', id: m.id, depth: 0, trash: true })).id).toBe(m.id)

    const q = `where[id][equals]=${m.id}&depth=0`
    expect((await rest('admin', 'GET', `/media?${q}`)).json.totalDocs).toBe(0)
    expect((await rest('admin', 'GET', `/media/count?${q}`)).json.totalDocs).toBe(0)
    expect((await rest('admin', 'GET', `/media/${m.id}?depth=0`)).status).toBe(404)
    expect((await rest('admin', 'GET', `/media?${q}&trash=true`)).json.totalDocs).toBe(1)
    expect((await rest('admin', 'GET', `/media/count?${q}&trash=true`)).json.totalDocs).toBe(1)
    expect((await rest('admin', 'GET', `/media/${m.id}?depth=0&trash=true`)).status).toBe(200)
  })

  it('an anonymous visitor cannot read a trashed photo, even with ?trash=true', async () => {
    const m = await photo()
    await trash(m.id)
    const q = `where[id][equals]=${m.id}&depth=0&trash=true`
    expect((await rest('anon', 'GET', `/media?${q}`)).json.totalDocs).toBe(0)
    expect((await rest('anon', 'GET', `/media/count?${q}`)).json.totalDocs).toBe(0)
    expect((await rest('anon', 'GET', `/media/${m.id}?depth=0&trash=true`)).status).toBe(404)
    // A live approved photo is still public.
    const live = await photo()
    expect((await rest('anon', 'GET', `/media/${live.id}?depth=0`)).status).toBe(200)
  })
})

describe('access (decision 86: staff trash, only the admin deletes for good)', () => {
  it('editor: PATCH deletedAt 200, DELETE 403; admin: DELETE 200', async () => {
    const m = await photo()
    expect((await rest('editor', 'PATCH', `/media/${m.id}`, { deletedAt: new Date().toISOString() })).status).toBe(200)
    expect((await payload.findByID({ collection: 'media', id: m.id, depth: 0, trash: true })).deletedAt).toBeTruthy()

    expect((await rest('editor', 'DELETE', `/media/${m.id}?trash=true`)).status).toBe(403)
    expect((await payload.count({ collection: 'media', where: { id: { equals: m.id } }, trash: true })).totalDocs).toBe(1)

    expect((await rest('admin', 'DELETE', `/media/${m.id}?trash=true`)).status).toBe(200)
    expect((await payload.count({ collection: 'media', where: { id: { equals: m.id } }, trash: true })).totalDocs).toBe(0)
  })

  it('editor: a live photo cannot be deleted for good either', async () => {
    const m = await photo()
    expect((await rest('editor', 'DELETE', `/media/${m.id}`)).status).toBe(403)
    expect((await payload.count({ collection: 'media', where: { id: { equals: m.id } } })).totalDocs).toBe(1)
  })
})

describe('server time', () => {
  it('a backdated deletedAt from the client is ignored; the server time is stored', async () => {
    const m = await photo()
    const now = new Date('2026-11-30T09:15:00.000Z')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
    const res = await rest('editor', 'PATCH', `/media/${m.id}`, { deletedAt: '2020-01-01T00:00:00.000Z' })
    expect(res.status).toBe(200)
    vi.useRealTimers()
    expect((await payload.findByID({ collection: 'media', id: m.id, depth: 0, trash: true })).deletedAt).toBe(now.toISOString())
  })

  it('a second trash write keeps the first time', async () => {
    const m = await photo()
    const first = (await trash(m.id)).deletedAt
    await payload.update({ collection: 'media', id: m.id, trash: true, data: { deletedAt: '2020-01-01T00:00:00.000Z' } as never, context: { skipAi: true } })
    expect((await payload.findByID({ collection: 'media', id: m.id, depth: 0, trash: true })).deletedAt).toBe(first)
  })
})

describe('restore', () => {
  it('deletedAt: null with locale en (req.locale not tr) restores an approved photo', async () => {
    const m = await photo()
    await trash(m.id)
    const r = await payload.update({ collection: 'media', id: m.id, locale: 'en', trash: true, data: { deletedAt: null } as never })
    expect(r.deletedAt ?? null).toBeNull()
    expect((await payload.findByID({ collection: 'media', id: m.id, depth: 0 })).status).toBe('approved')
  })

  it("the admin's RestoreButton request (no ?locale) restores an approved photo", async () => {
    const m = await photo()
    await trash(m.id)
    const res = await rest('editor', 'PATCH', `/media?trash=true&where[and][0][id][equals]=${m.id}&where[and][1][deletedAt][exists]=true`, { deletedAt: null })
    expect(res.status).toBe(200)
    expect((await payload.findByID({ collection: 'media', id: m.id, depth: 0 })).deletedAt ?? null).toBeNull()
  })
})

describe('public readers', () => {
  it('sitemap: a trashed approved photo is left out', async () => {
    const live = await photo()
    const gone = await photo()
    await trash(gone.id)
    const slugs = new Set((await loadSitemapPhotoDocs(payload)).flatMap((d) => Object.values(d.paths)).filter(Boolean).map((p) => p!.split('/').pop()))
    expect(slugs.has(live.seoFilename!)).toBe(true)
    expect(slugs.has(gone.seoFilename!)).toBe(false)
  })

  it('search: a trashed approved photo is left out and the limit is still filled', async () => {
    const word = `zrkvt${stamp}`
    // Same text: equal scores, ties broken by id, so the trashed (lowest id) would take a slot if filtered after LIMIT.
    const [a, b, c] = [await photo({ title: word }), await photo({ title: word }), await photo({ title: word })]
    await trash(a!.id)
    const r = await searchSite(payload, word, 'tr', { limit: 2 })
    if (!r.ok) throw new Error(JSON.stringify(r.errors))
    expect(r.value.media.map((d) => d.id).sort()).toEqual([b!.id, c!.id].sort())
  })

  it('gallery feed: trashing between two pages neither repeats nor skips a live photo', async () => {
    const cat = await payload.create({ collection: 'categories', locale: 'tr', data: { name: `Çöp galeri ${stamp}`, _status: 'published' } })
    otherIds.push({ collection: 'categories', id: cat.id })
    const photos = []
    for (let i = 0; i < 5; i++) photos.push(await photo({ category: cat.id }))
    const newestFirst = photos.map((p) => p.id).sort((x, y) => y - x)

    const page1 = await getGalleryPage('tr', { categoryId: cat.id, cursor: START_CURSOR_ID, limit: 2 })
    expect(page1.items.map((i) => i.id)).toEqual(newestFirst.slice(0, 2))
    // One already shown and one not yet shown go to the trash.
    await trash(newestFirst[1]!)
    await trash(newestFirst[2]!)
    const cursor = Number(Buffer.from(page1.nextCursor!, 'base64url').toString().slice(1))
    const page2 = await getGalleryPage('tr', { categoryId: cat.id, cursor, limit: 2 })
    expect(page2.items.map((i) => i.id)).toEqual(newestFirst.slice(3, 5))
    expect(page2.nextCursor).toBeNull()
  })
})

describe('pages that show photos', () => {
  it('category page: a trashed photo neither crashes it (spike #275 §5) nor takes a slot of the limit', async () => {
    const slug = `cop-kategori-${stamp}`
    const cat = await payload.create({ collection: 'categories', locale: 'tr', data: { name: `Çöp kategori ${stamp}`, slug, _status: 'published' } })
    otherIds.push({ collection: 'categories', id: cat.id })
    const [a, b, c] = [await photo({ category: cat.id }), await photo({ category: cat.id }), await photo({ category: cat.id })]
    await trash(a!.id)
    const data = await getCategory('tr', slug, 2)
    expect(data!.photos.map((p) => p.id).sort()).toEqual([b!.id, c!.id].sort())
  })

  it('project page: a trashed photo leaves the gallery; a trashed cover hands the hero to gallery[0]', async () => {
    const [cover, g1, g2] = [await photo(), await photo(), await photo()]
    const slug = `cop-proje-${stamp}`
    const p = await payload.create({ collection: 'projects', locale: 'tr', data: { title: `Çöp proje ${stamp}`, slug, _status: 'published', cover: cover.id, gallery: [g1.id, cover.id, g2.id] } })
    otherIds.push({ collection: 'projects', id: p.id })
    await trash(cover.id)
    const data = await getProject('tr', slug)
    expect(data!.cover).toBeUndefined()
    expect(data!.gallery.map((m) => m.id)).toEqual([g1.id, g2.id])
  })
})

describe('queued AI jobs on a trashed photo', () => {
  it('tagImage, translateMedia and seoRename end with Media.NotFound, without throwing', async () => {
    const m = await photo({ status: 'pending' })
    await trash(m.id)
    const req = await createLocalReq({}, payload)
    const input = { mediaId: String(m.id) }
    const run = (task: { handler: unknown }) => (task.handler as (a: unknown) => Promise<{ output: { result: string } }>)({ input, req, job: {}, tasks: {}, inlineTask: () => {} })
    expect((await run(tagImageTask)).output.result).toBe('Media.NotFound')
    expect((await run(translateMediaTask)).output.result).toBe('Media.NotFound')
    expect((await run(seoRenameTask)).output.result).toBe('Media.NotFound')
  })
})

describe('admin Turkish (owner decision on #277: fix the bad trash/restore strings)', () => {
  it('overrides the restore strings media shows, and no count string puts the plural label after the number', async () => {
    const general = ((await config).i18n?.translations as { tr: { general: Record<string, string> } }).tr.general
    // Media has no drafts: RestoreButton shows aboutToRestore / aboutToRestoreCount (Payload's own: "'yi geri yüklemek üzeresiniz").
    expect(general.aboutToRestore).toBe('{{label}} <1>{{title}}</1> geri yüklenecek. Emin misiniz?')
    for (const key of ['aboutToTrashCount', 'aboutToRestoreCount', 'aboutToRestoreAsDraftCount', 'aboutToPermanentlyDeleteTrash']) {
      expect(general[key], key).toBeDefined()
      expect(general[key], key).not.toMatch(/\{\{count\}\}(<\/0>)?\s*(<1>)?\{\{label\}\}/)
    }
  })
})
