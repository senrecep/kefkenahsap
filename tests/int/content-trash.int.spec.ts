// #282 (decision 69): projects, guides, pages, regions and references go to the trash. The four with drafts follow the
// category path of #281 (decisions 92, 93): the editor trashes through POST /api/<collection>/:id/trash (column-only
// seam), Payload's own Delete/Restore stay with the admin. References have no drafts and use Payload's trash path (as tags).
import { createLocalReq, getPayload, handleEndpoints, type Payload } from 'payload'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { getImage } from '@/lib/data/gallery'
import { getGuide, getGuides } from '@/lib/data/guides'
import { CMS_PAGES, getPage } from '@/lib/data/pages'
import { getProject, getProjectCards, getReferences } from '@/lib/data/projects'
import { getRegion, getRegions } from '@/lib/data/regions'
import { getSitemapPageDocs } from '@/lib/data/seo'
import { searchSite } from '@/lib/search/search'
import { moveToTrash } from '@/lib/trash/move'
import config from '@/payload.config'

vi.mock('next/cache', async (orig) => ({ ...(await orig<typeof import('next/cache')>()), unstable_cache: (fn: () => unknown) => fn }))

type Drafted = 'projects' | 'guides' | 'pages' | 'regions'
type Slug = Drafted | 'references' | 'media' | 'users'
let payload: Payload
const stamp = Date.now()
const created: { collection: Slug; id: number }[] = []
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
const titleField: Record<Drafted, 'title' | 'name'> = { projects: 'title', guides: 'title', pages: 'title', regions: 'name' }
async function doc(collection: Drafted, over: Record<string, unknown> = {}) {
  const k = `${stamp}-${++n}`
  const d = await payload.create({ collection, locale: 'tr', data: { [titleField[collection]]: `Çöp ${collection} ${k}`, slug: `cop-${collection}-${k}`, _status: 'published', ...over } as never, context: { skipAi: true } })
  created.push({ collection, id: d.id })
  return d as unknown as { id: number; slug: string }
}
async function reference(over: Record<string, unknown> = {}) {
  const d = await payload.create({ collection: 'references', locale: 'tr', data: { name: `Çöp referans ${stamp}-${++n}`, ...over } as never })
  created.push({ collection: 'references', id: d.id })
  return d
}
async function photo(over: Record<string, unknown> = {}) {
  const k = `int-contenttrash-${stamp}-${++n}`
  const data = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 70, g: 80, b: 60 } } }).webp().toBuffer()
  const d = await payload.create({
    collection: 'media',
    locale: 'tr',
    data: { seoFilename: k, title: `Çöp ${k}`, alt: `Ahşap ${k}`, status: 'approved', ...over } as never,
    file: { data, mimetype: 'image/webp', name: `${k}.webp`, size: data.length },
    context: { skipAi: true },
  })
  created.push({ collection: 'media', id: d.id })
  return d
}
const seamTrash = async (collection: Drafted, id: number) => {
  const r = await moveToTrash({ req: await createLocalReq({}, payload), collection, id })
  if (!r.ok) throw new Error(JSON.stringify(r.errors))
}
const exists = async (collection: Slug, id: number) => (await payload.count({ collection, where: { id: { equals: id } }, trash: true })).totalDocs === 1
const deletedAt = async (collection: Slug, id: number) => ((await payload.findByID({ collection, id, trash: true, depth: 0 })) as { deletedAt?: string | null }).deletedAt ?? null
const search = async (word: string, limit?: number) => {
  const r = await searchSite(payload, word, 'tr', limit ? { limit } : {})
  if (!r.ok) throw new Error(JSON.stringify(r.errors))
  return r.value
}

beforeAll(async () => {
  payload = await getPayload({ config: await config })
  for (const role of ['admin', 'editor'] as const) {
    const email = `contenttrash-${role}-${stamp}@example.test`
    const password = `P-${stamp}-${role}`
    created.push({ collection: 'users', id: (await payload.create({ collection: 'users', data: { email, password, role } as never })).id })
    tokens[role] = (await payload.login({ collection: 'users', data: { email, password } })).token!
  }
})
afterAll(async () => {
  for (const { collection, id } of created.reverse()) await payload.delete({ collection, id, trash: true } as never).catch(() => {})
})

describe.each(['projects', 'guides', 'pages', 'regions'] as const)('%s: drafts, so the column-only seam (decisions 92, 93)', (collection) => {
  it('editor: Payload trash PATCH and DELETE 403; POST /trash 200; DELETE of the trashed doc 403; admin: DELETE 200', async () => {
    const d = await doc(collection)
    expect((await rest('editor', 'PATCH', `/${collection}/${d.id}`, { deletedAt: new Date().toISOString() })).status).toBe(403)
    expect((await rest('editor', 'DELETE', `/${collection}/${d.id}`)).status).toBe(403)
    expect(await deletedAt(collection, d.id)).toBeNull()

    const res = await rest('editor', 'POST', `/${collection}/${d.id}/trash`)
    expect(res.status).toBe(200)
    expect(res.json.warnings).toEqual([])
    expect(await deletedAt(collection, d.id)).toBeTruthy()

    expect((await rest('editor', 'DELETE', `/${collection}/${d.id}?trash=true`)).status).toBe(403)
    expect(await exists(collection, d.id)).toBe(true)
    expect((await rest('admin', 'DELETE', `/${collection}/${d.id}?trash=true`)).status).toBe(200)
    expect(await exists(collection, d.id)).toBe(false)
  })

  it("editor: Payload's Restore is refused and the doc stays in the trash; anonymous: 401; unknown id: 404", async () => {
    const d = await doc(collection)
    expect((await rest(null, 'POST', `/${collection}/${d.id}/trash`)).status).toBe(401)
    expect((await rest(null, 'GET', `/${collection}/${d.id}/trash`)).status).toBe(401)
    expect((await rest('editor', 'POST', `/${collection}/2000000000/trash`)).status).toBe(404)
    await seamTrash(collection, d.id)
    const restoreUrl = `/${collection}?trash=true&where[and][0][id][equals]=${d.id}&where[and][1][deletedAt][exists]=true`
    // staffUpdatesUntrashed is a Where on the stored doc: the editor's bulk restore matches nothing.
    expect((await rest('editor', 'PATCH', restoreUrl, { deletedAt: null, _status: 'draft' })).json.docs).toEqual([])
    expect(await deletedAt(collection, d.id)).toBeTruthy()
  })

  it('anonymous REST read with ?trash=true does not list it', async () => {
    const d = await doc(collection)
    await seamTrash(collection, d.id)
    const res = await rest(null, 'GET', `/${collection}?trash=true&where[id][equals]=${d.id}&depth=0`)
    expect(res.json.docs).toEqual([])
  })
})

describe('references: no drafts, Payload trash path (as tags)', () => {
  it('editor: PATCH deletedAt 200 (server time), DELETE 403; admin: DELETE 200', async () => {
    const r = await reference()
    const now = new Date('2026-11-30T09:15:00.000Z')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
    try {
      expect((await rest('editor', 'PATCH', `/references/${r.id}`, { deletedAt: '2020-01-01T00:00:00.000Z' })).status).toBe(200)
    } finally {
      vi.useRealTimers()
    }
    expect(await deletedAt('references', r.id)).toBe(now.toISOString())
    expect((await rest('editor', 'DELETE', `/references/${r.id}?trash=true`)).status).toBe(403)
    expect(await exists('references', r.id)).toBe(true)
    expect((await rest('admin', 'DELETE', `/references/${r.id}?trash=true`)).status).toBe(200)
    expect(await exists('references', r.id)).toBe(false)
  })

  it('a trashed reference leaves /referanslar; anonymous ?trash=true does not list it', async () => {
    const r = await reference()
    expect((await getReferences('tr')).map((x) => x.id)).toContain(r.id)
    await payload.update({ collection: 'references', id: r.id, data: { deletedAt: new Date().toISOString() } as never })
    expect((await getReferences('tr')).map((x) => x.id)).not.toContain(r.id)
    expect((await rest(null, 'GET', `/references?trash=true&where[id][equals]=${r.id}&depth=0`)).json.docs).toEqual([])
  })

  it("a reference's trashed project leaves its project list (the join), the page still renders", async () => {
    const r = await reference()
    const [live, gone] = [await doc('projects', { reference: r.id }), await doc('projects', { reference: r.id })]
    await seamTrash('projects', gone.id)
    const mine = (await getReferences('tr')).find((x) => x.id === r.id)
    expect(mine!.projects.map((p) => p.id)).toEqual([live.id])
  })
})

describe('a trashed doc is off the public site', () => {
  it('project: page 404 (no loader finds it), list, sitemap and search leave it out', async () => {
    const word = `pjqzv${stamp}`
    const p = await doc('projects', { title: `Proje ${word}` })
    expect(await getProject('tr', p.slug)).not.toBeNull()
    await seamTrash('projects', p.id)
    expect(await getProject('tr', p.slug)).toBeNull()
    expect((await getProjectCards('tr')).map((x) => x.id)).not.toContain(p.id)
    const sitemap = await getSitemapPageDocs()
    expect(JSON.stringify(sitemap.projects)).not.toContain(p.slug)
    expect((await search(word)).projects.map((x) => x.id)).not.toContain(p.id)
  })

  it('guide: page 404, list, sitemap and search leave it out', async () => {
    const word = `gdqzv${stamp}`
    const g = await doc('guides', { title: `Rehber ${word}` })
    expect(await getGuide('tr', g.slug)).not.toBeNull()
    await seamTrash('guides', g.id)
    expect(await getGuide('tr', g.slug)).toBeNull()
    expect((await getGuides('tr')).map((x) => (x as unknown as { id: number }).id)).not.toContain(g.id)
    expect(JSON.stringify((await getSitemapPageDocs()).guides)).not.toContain(g.slug)
    expect((await search(word)).guides.map((x) => x.id)).not.toContain(g.id)
  })

  it('search: a trashed project or guide never takes a slot of the limit', async () => {
    const word = `sxqjr${stamp}`
    const [pa, pb, pc] = [await doc('projects', { title: word }), await doc('projects', { title: word }), await doc('projects', { title: word })]
    const [ga, gb, gc] = [await doc('guides', { title: word }), await doc('guides', { title: word }), await doc('guides', { title: word })]
    await seamTrash('projects', pa.id)
    await seamTrash('guides', ga.id)
    const r = await search(word, 2)
    expect(r.projects.map((d) => d.id).sort()).toEqual([pb.id, pc.id].sort())
    expect(r.guides.map((d) => d.id).sort()).toEqual([gb.id, gc.id].sort())
  })

  it('region: page 404, list (and so its sitemap) leaves it out', async () => {
    const reg = await doc('regions')
    expect(await getRegion('tr', reg.slug)).not.toBeNull()
    await seamTrash('regions', reg.id)
    expect(await getRegion('tr', reg.slug)).toBeNull()
    expect((await getRegions('tr')).map((x) => x.id)).not.toContain(reg.id)
  })

  it("page: a trashed CMS page is not read; its fixed route falls back to the site's own text", async () => {
    // A page only shows through a fixed route (CMS_PAGES); getPage null = that route's in-repo template.
    const slug = `cop-sayfa-${stamp}`
    const pg = await doc('pages', { slug })
    expect((await getPage('tr', [slug]))?.id).toBe(pg.id)
    await seamTrash('pages', pg.id)
    expect(await getPage('tr', [slug])).toBeNull()
  })

  it("a photo whose project is in the trash still renders, without the project", async () => {
    const p = await doc('projects')
    const m = await photo({ project: p.id })
    await seamTrash('projects', p.id)
    const item = await getImage('tr', m.seoFilename!)
    expect(item).not.toBeNull()
    expect(item!.project).toBeUndefined()
  })
})

describe('the shared public read rule (src/access) covers the earlier trash collections too', () => {
  it('anonymous ?trash=true lists no trashed photo or category', async () => {
    const m = await photo()
    await payload.update({ collection: 'media', id: m.id, data: { deletedAt: new Date().toISOString() } as never })
    expect((await rest(null, 'GET', `/media?trash=true&where[id][equals]=${m.id}&depth=0`)).json.docs).toEqual([])
    const c = await payload.create({ collection: 'categories', locale: 'tr', data: { name: `Çöp kategori ${stamp}`, _status: 'published' } as never, context: { skipAi: true } })
    try {
      const r = await moveToTrash({ req: await createLocalReq({}, payload), collection: 'categories', id: c.id })
      if (!r.ok) throw new Error(JSON.stringify(r.errors))
      expect((await rest(null, 'GET', `/categories?trash=true&where[id][equals]=${c.id}&depth=0`)).json.docs).toEqual([])
      // Staff still see it in the trash.
      expect(((await rest('editor', 'GET', `/categories?trash=true&where[id][equals]=${c.id}&depth=0`)).json.docs as unknown[]).length).toBe(1)
    } finally {
      await payload.delete({ collection: 'categories', id: c.id, trash: true }).catch(() => {})
    }
  })

  it('anonymous ?trash=true lists no trashed tag', async () => {
    const t = await payload.create({ collection: 'tags', locale: 'tr', data: { name: `Çöp etiket ${stamp}`, axis: 'wood' } as never })
    try {
      await payload.update({ collection: 'tags', id: t.id, data: { deletedAt: new Date().toISOString() } as never })
      expect((await rest(null, 'GET', `/tags?trash=true&where[id][equals]=${t.id}&depth=0`)).json.docs).toEqual([])
      expect(((await rest('editor', 'GET', `/tags?trash=true&where[id][equals]=${t.id}&depth=0`)).json.docs as unknown[]).length).toBe(1)
    } finally {
      await payload.delete({ collection: 'tags', id: t.id, trash: true }).catch(() => {})
    }
  })
})

describe('trash warnings: an old WP address that 301s here', () => {
  it('the Hakkımızda page (old /hakkimizda/): its address keeps the built-in text while the page is in the trash', async () => {
    const slug = CMS_PAGES['/hakkimizda'][0]
    // The seed page may already hold the slug in this DB; it is the one the warning is about either way.
    const own = (await payload.find({ collection: 'pages', locale: 'tr', draft: true, trash: true, where: { slug: { equals: slug } }, limit: 1, depth: 0 })).docs[0]
    const page = own ?? (await doc('pages', { slug }))
    const res = await rest('editor', 'GET', `/pages/${page.id}/trash`)
    expect(res.status).toBe(200)
    expect(res.json.warnings).toEqual(['Eski sitedeki bu sayfanın adresi buraya yönleniyor; sayfa çöp kutusundayken o adreste sitenin hazır metni görünür.'])
    expect(await deletedAt('pages', page.id)).toBeNull()
  })
})
