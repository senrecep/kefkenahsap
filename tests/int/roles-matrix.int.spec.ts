// #264: the editor/admin permission matrix (docs/kolay-panel/roles.md), pinned as it behaves today. Rows marked
// "today" are the gaps decision 86 closes; the issue named next to each flips its assertion when it lands.
import { getPayload, type CollectionSlug, type Payload } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { routing } from '@/i18n/routing'
import config from '@/payload.config'

let payload: Payload
const stamp = Date.now()
// Access functions only read `role` (and `id` for self); the content rows need no real account.
const admin = { id: 900_001, role: 'admin', collection: 'users', email: 'admin@example.test' } as never
const editor = { id: 900_002, role: 'editor', collection: 'users', email: 'editor@example.test' } as never
const asEditor = { overrideAccess: false, user: editor } as const
const asAdmin = { overrideAccess: false, user: admin } as const
const forbidden = { status: 403 } // Payload's Forbidden, not a validation error
const tr = routing.defaultLocale
const other = routing.locales.find((l) => l !== tr)!

const cleanup: { collection: CollectionSlug; id: number }[] = []
let gaIdBefore: string | null | undefined // undefined until beforeAll has read it

beforeAll(async () => {
  payload = await getPayload({ config: await config })
  gaIdBefore = (await payload.findGlobal({ slug: 'siteSettings', depth: 0 })).gaId ?? null
})
afterAll(async () => {
  if (gaIdBefore === undefined) return // beforeAll failed: nothing was changed
  await payload.updateGlobal({ slug: 'siteSettings', data: { gaId: gaIdBefore } })
  for (const { collection, id } of cleanup.reverse()) await payload.delete({ collection, id }).catch(() => {})
})

let n = 0
const newGuide = async () => {
  const g = await payload.create({ collection: 'guides', locale: tr, data: { title: `Yetki ${stamp} ${++n}`, _status: 'draft' } })
  cleanup.push({ collection: 'guides', id: g.id })
  return g
}

describe('editor: content work (decision 86, target and today)', () => {
  it('publishes Turkish', async () => {
    const g = await newGuide()
    await payload.update({ collection: 'guides', id: g.id, locale: tr, publishSpecificLocale: tr, data: { _status: 'published' }, ...asEditor })
    const pub = await payload.findByID({ collection: 'guides', id: g.id, locale: tr, draft: false, depth: 0 })
    expect(pub._status).toBe('published')
  })

  it('creates a tag', async () => {
    const t = await payload.create({ collection: 'tags', data: { name: `yetki-${stamp}`, axis: 'type' }, ...asEditor })
    cleanup.push({ collection: 'tags', id: t.id })
    expect(t.id).toBeTypeOf('number')
  })

  it('edits a category text', async () => {
    const c = await payload.create({ collection: 'categories', locale: tr, data: { name: `Yetki ${stamp}`, _status: 'draft' } })
    cleanup.push({ collection: 'categories', id: c.id })
    const u = await payload.update({ collection: 'categories', id: c.id, locale: tr, draft: true, data: { name: `Yetki metin ${stamp}` }, ...asEditor })
    expect(u.name).toBe(`Yetki metin ${stamp}`)
  })
})

describe('editor: admin-only rows that are still open today', () => {
  it('today: deletes a guide permanently (target admin only; trash with #282; photos: #277, categories/tags: #281)', async () => {
    const g = await newGuide()
    await payload.delete({ collection: 'guides', id: g.id, ...asEditor })
    const left = await payload.find({ collection: 'guides', where: { id: { equals: g.id } }, depth: 0 })
    expect(left.totalDocs).toBe(0)
  })

  it('today: photos (#277), categories and tags (#281) have a trash; the rest come with #282', () => {
    const content: CollectionSlug[] = ['media', 'projects', 'guides', 'pages', 'regions', 'references', 'categories', 'tags']
    expect(content.filter((slug) => payload.collections[slug].config.trash)).toEqual(['media', 'categories', 'tags'])
  })
})

describe('admin only (target and today)', () => {
  it('publishing another language: the editor is refused (#265), the admin publishes it', async () => {
    const g = await newGuide()
    const publishOther = (as: typeof asEditor | typeof asAdmin) =>
      payload.update({ collection: 'guides', id: g.id, locale: other, publishSpecificLocale: other, data: { title: `${other} ${stamp}`, _status: 'published' }, ...as })
    const live = () => payload.findByID({ collection: 'guides', id: g.id, locale: other, fallbackLocale: false, draft: false, depth: 0 })

    await expect(publishOther(asEditor)).rejects.toMatchObject(forbidden)
    expect((await live()).title ?? null).toBeNull()
    await publishOther(asAdmin)
    expect((await live()).title).toBe(`${other} ${stamp}`)
  })

  it('AI settings and AI usage: editor is refused, admin reads', async () => {
    await expect(payload.findGlobal({ slug: 'aiSettings', ...asEditor })).rejects.toMatchObject(forbidden)
    await expect(payload.updateGlobal({ slug: 'aiSettings', data: {}, ...asEditor })).rejects.toMatchObject(forbidden)
    await expect(payload.find({ collection: 'ai-usage', ...asEditor })).rejects.toMatchObject(forbidden)
    await expect(payload.findGlobal({ slug: 'aiSettings', ...asAdmin })).resolves.toBeTruthy()
  })

  it('site settings: the technical fields stay admin-only (an editor change is dropped)', async () => {
    await payload.updateGlobal({ slug: 'siteSettings', data: { gaId: 'G-ADMIN1' }, ...asAdmin })
    await payload.updateGlobal({ slug: 'siteSettings', data: { gaId: 'G-EDITOR1' }, ...asEditor })
    expect((await payload.findGlobal({ slug: 'siteSettings', depth: 0 })).gaId).toBe('G-ADMIN1')
  })

  it('users: an editor cannot create, list others, delete, or promote themselves', async () => {
    const other = await payload.create({ collection: 'users', data: { email: `diger-${stamp}@example.test`, password: `P-${stamp}-x`, role: 'editor' }, user: admin })
    const me = await payload.create({ collection: 'users', data: { email: `editor-${stamp}@example.test`, password: `P-${stamp}-y`, role: 'editor' }, user: admin })
    cleanup.push({ collection: 'users', id: other.id }, { collection: 'users', id: me.id })
    const self = { ...me, collection: 'users' } as never

    await expect(payload.create({ collection: 'users', data: { email: `yeni-${stamp}@example.test`, password: `P-${stamp}-z` }, overrideAccess: false, user: self })).rejects.toMatchObject(forbidden)
    const seen = await payload.find({ collection: 'users', depth: 0, limit: 100, overrideAccess: false, user: self })
    expect(seen.docs.map((u) => u.id)).toEqual([me.id])
    await expect(payload.delete({ collection: 'users', id: other.id, overrideAccess: false, user: self })).rejects.toMatchObject(forbidden)
    await payload.update({ collection: 'users', id: me.id, data: { role: 'admin' }, overrideAccess: false, user: self })
    expect((await payload.findByID({ collection: 'users', id: me.id, depth: 0 })).role).toBe('editor')
  })
})
