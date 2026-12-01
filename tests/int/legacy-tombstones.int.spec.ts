// #279 (decisions 71, 88, 91, 94, 95): a legacy WP photo leaves a tombstone when it goes to the trash and when the admin
// deletes it for good, so its old URLs reach the category page in one hop; restore takes the tombstone away again.
import { getPayload, handleEndpoints, type Payload } from 'payload'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Tombstones } from '@/lib/legacy/resolve'
import config from '@/payload.config'

let payload: Payload
const stamp = Date.now()
const mediaIds: number[] = []
const userIds: number[] = []
const categoryIds: number[] = []
const seedKeys: string[] = []
const tokens: Record<'admin' | 'editor', string> = { admin: '', editor: '' }
const TOKEN = `int-internal-${stamp}`
const envToken = process.env.INTERNAL_API_TOKEN

const rest = async (who: 'admin' | 'editor' | null, method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await handleEndpoints({
    config,
    request: new Request(`http://localhost:3000/api${url}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      headers: { 'Content-Type': 'application/json', ...(who ? { Authorization: `JWT ${tokens[who]}` } : {}), ...headers },
    }),
  })
  return { status: res.status, json: (await res.json().catch(() => null)) as Record<string, unknown> | null }
}

let n = 0
async function legacyPhoto(category?: number) {
  const k = `int-tomb-${stamp}-${++n}`
  const seedKey = `korkuluk-ve-cit/${k}.webp`
  seedKeys.push(seedKey)
  const data = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 90, g: 80, b: 60 } } }).webp().toBuffer()
  const doc = await payload.create({
    collection: 'media',
    locale: 'tr',
    data: { seedKey, seoFilename: k, title: `Mezar ${k}`, alt: `Ahşap korkuluk ${k}`, status: 'approved', ...(category ? { category } : {}) } as never,
    file: { data, mimetype: 'image/webp', name: `${k}.webp`, size: data.length },
    context: { skipAi: true },
  })
  mediaIds.push(doc.id)
  return doc
}
const tombstoneOf = async (seedKey: string) =>
  (await payload.find({ collection: 'legacy-tombstones', where: { seedKey: { equals: seedKey } }, depth: 0 })).docs[0]

let category = 0
beforeAll(async () => {
  payload = await getPayload({ config: await config })
  for (const role of ['admin', 'editor'] as const) {
    const email = `tomb-${role}-${stamp}@example.test`
    const password = `P-${stamp}-${role}`
    userIds.push((await payload.create({ collection: 'users', data: { email, password, role } as never })).id)
    tokens[role] = (await payload.login({ collection: 'users', data: { email, password } })).token!
  }
  const c = await payload.create({ collection: 'categories', locale: 'tr', data: { name: `Korkuluk ${stamp}`, slug: `korkuluk-${stamp}`, _status: 'published' } })
  await payload.update({ collection: 'categories', id: c.id, locale: 'en', data: { name: `Railings ${stamp}`, slug: `railings-${stamp}`, _status: 'published' } })
  category = c.id
  categoryIds.push(c.id)
})
afterAll(async () => {
  if (envToken === undefined) delete process.env.INTERNAL_API_TOKEN
  else process.env.INTERNAL_API_TOKEN = envToken
  for (const id of mediaIds) await payload.delete({ collection: 'media', id, trash: true }).catch(() => {})
  await payload.delete({ collection: 'legacy-tombstones', where: { seedKey: { in: seedKeys } } }).catch(() => {})
  for (const id of categoryIds) await payload.delete({ collection: 'categories', id }).catch(() => {})
  for (const id of userIds) await payload.delete({ collection: 'users', id }).catch(() => {})
})

describe('tombstone writes', () => {
  it('trash writes one (seedKey, file stems, seoFilename, category and its TR slug); restore removes it', async () => {
    const m = await legacyPhoto(category)
    expect((await rest('editor', 'PATCH', `/media/${m.id}`, { deletedAt: new Date().toISOString() })).status).toBe(200)
    const t = await tombstoneOf(m.seedKey!)
    expect(t).toMatchObject({ seedKey: m.seedKey, seoFilename: m.seoFilename, category, categorySlug: `korkuluk-${stamp}` })
    expect(t!.stems).toContain(m.filename!.replace(/\.webp$/, ''))

    const restore = await rest('editor', 'PATCH', `/media?trash=true&where[and][0][id][equals]=${m.id}&where[and][1][deletedAt][exists]=true`, { deletedAt: null })
    expect(restore.status).toBe(200)
    expect(await tombstoneOf(m.seedKey!)).toBeUndefined()
  })

  it("the admin's direct delete for good (never trashed) writes one", async () => {
    const m = await legacyPhoto(category)
    expect((await rest('admin', 'DELETE', `/media/${m.id}`)).status).toBe(200)
    expect(await tombstoneOf(m.seedKey!)).toMatchObject({ seedKey: m.seedKey, category, categorySlug: `korkuluk-${stamp}` })
  })

  it('deleting a trashed photo for good keeps the one tombstone the trash wrote', async () => {
    const m = await legacyPhoto()
    await rest('editor', 'PATCH', `/media/${m.id}`, { deletedAt: new Date().toISOString() })
    expect((await rest('admin', 'DELETE', `/media/${m.id}?trash=true`)).status).toBe(200)
    const all = await payload.find({ collection: 'legacy-tombstones', where: { seedKey: { equals: m.seedKey } }, depth: 0 })
    expect(all.totalDocs).toBe(1)
    expect(all.docs[0]!.category ?? null).toBeNull()
  })

  it('a photo without a seedKey (not from the old site) writes none', async () => {
    const before = (await payload.count({ collection: 'legacy-tombstones' })).totalDocs
    const data = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 1, g: 2, b: 3 } } }).webp().toBuffer()
    const m = await payload.create({ collection: 'media', locale: 'tr', data: { alt: 'Yeni', status: 'approved' } as never, file: { data, mimetype: 'image/webp', name: `new-${stamp}.webp`, size: data.length }, context: { skipAi: true } })
    mediaIds.push(m.id)
    expect((await rest('admin', 'DELETE', `/media/${m.id}`)).status).toBe(200)
    expect((await payload.count({ collection: 'legacy-tombstones' })).totalDocs).toBe(before)
  })

  it('is not reachable over REST, even for the admin', async () => {
    expect((await rest('admin', 'POST', '/legacy-tombstones', { seedKey: `x-${stamp}` })).status).toBe(403)
  })
})

describe('GET /api/media/tombstones', () => {
  it('answers 404 without the internal token, with a wrong one, and when none is configured', async () => {
    delete process.env.INTERNAL_API_TOKEN
    expect((await rest(null, 'GET', '/media/tombstones', undefined, { 'x-internal-token': '' })).status).toBe(404)
    process.env.INTERNAL_API_TOKEN = TOKEN
    expect((await rest(null, 'GET', '/media/tombstones')).status).toBe(404)
    expect((await rest('admin', 'GET', '/media/tombstones', undefined, { 'x-internal-token': `${TOKEN}x` })).status).toBe(404)
  })

  it('lists trashed photos as 302 and deleted ones as 301, each to its category per locale (else the gallery)', async () => {
    process.env.INTERNAL_API_TOKEN = TOKEN
    const trashed = await legacyPhoto(category)
    const deleted = await legacyPhoto(category)
    const orphan = await legacyPhoto()
    await rest('editor', 'PATCH', `/media/${trashed.id}`, { deletedAt: new Date().toISOString() })
    await rest('admin', 'DELETE', `/media/${deleted.id}`)
    await rest('admin', 'DELETE', `/media/${orphan.id}`)

    const res = await rest(null, 'GET', '/media/tombstones', undefined, { 'x-internal-token': TOKEN })
    expect(res.status).toBe(200)
    const body = res.json as unknown as Tombstones
    expect(body.bySeedKey[trashed.seedKey!]).toEqual({ status: 302, targets: expect.objectContaining({ tr: `/tr/korkuluk-${stamp}`, en: `/en/railings-${stamp}`, de: '/de/galerie' }) })
    expect(body.bySeedKey[deleted.seedKey!]).toEqual({ status: 301, targets: expect.objectContaining({ tr: `/tr/korkuluk-${stamp}`, ru: '/ru/galereya' }) })
    expect(body.bySlug[deleted.seoFilename!]).toEqual(body.bySeedKey[deleted.seedKey!])
    expect(body.bySeedKey[orphan.seedKey!]!.targets).toMatchObject({ tr: '/tr/galeri', en: '/en/gallery' })
  })

  it('keeps a deleted slug redirecting while only a pending photo holds it; an approved one takes the page over', async () => {
    process.env.INTERNAL_API_TOKEN = TOKEN
    const deleted = await legacyPhoto(category)
    await rest('admin', 'DELETE', `/media/${deleted.id}`)
    const heir = await legacyPhoto(category)
    await payload.update({ collection: 'media', id: heir.id, data: { seoFilename: deleted.seoFilename, status: 'pending' } as never, context: { skipAi: true } })
    const slugs = async () => ((await rest(null, 'GET', '/media/tombstones', undefined, { 'x-internal-token': TOKEN })).json as unknown as Tombstones).bySlug
    expect((await slugs())[deleted.seoFilename!]).toMatchObject({ status: 301 })
    await payload.update({ collection: 'media', id: heir.id, data: { status: 'approved' } as never, context: { skipAi: true } })
    expect((await slugs())[deleted.seoFilename!]).toBeUndefined()
  })
})
