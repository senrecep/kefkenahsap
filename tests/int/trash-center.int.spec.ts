// #292 (decision 69): the editor's Çöp kutusu screen lists every content collection's trash in one list, with the days
// left until the purge. Restore reuses each collection's own path; "Kalıcı sil" and "Çöpü boşalt" are the admin's only.
import { createLocalReq, getPayload, handleEndpoints, type Payload, type TypedUser } from 'payload'
import sharp from 'sharp'
import { createFakeDateTimeProvider } from 'tsentials/time'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { listTrash, type TrashRow } from '@/lib/trash/center'
import { moveToTrash } from '@/lib/trash/move'
import config from '@/payload.config'

type Slug = 'projects' | 'guides' | 'categories' | 'tags' | 'pages' | 'regions' | 'references' | 'media' | 'users'
let payload: Payload
const stamp = Date.now()
const created: { collection: Slug; id: number }[] = []
const tokens: Record<'admin' | 'editor', string> = { admin: '', editor: '' }
let editor: TypedUser

const rest = async (who: 'admin' | 'editor', method: string, url: string, body?: unknown) => {
  const res = await handleEndpoints({
    config,
    request: new Request(`http://localhost:3000/api${url}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      headers: { 'Content-Type': 'application/json', Authorization: `JWT ${tokens[who]}` },
    }),
  })
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, unknown> }
}

const make = async (collection: Slug, data: Record<string, unknown>) => {
  const d = await payload.create({ collection, locale: 'tr', data: data as never, context: { skipAi: true } } as never)
  created.push({ collection, id: (d as { id: number }).id })
  return d as unknown as { id: number }
}
const seamTrash = async (collection: 'projects' | 'guides' | 'categories' | 'pages' | 'regions', id: number) => {
  const r = await moveToTrash({ req: await createLocalReq({}, payload), collection, id })
  if (!r.ok) throw new Error(JSON.stringify(r.errors))
}
// Payload's own trash path (no drafts): serverTrashTime writes the server time whatever is sent.
const payloadTrash = (collection: 'tags' | 'references' | 'media', id: number) =>
  payload.update({ collection, id, data: { deletedAt: new Date().toISOString() } as never, context: { skipAi: true } })
const deletedAt = async (collection: Slug, id: number) =>
  ((await payload.findByID({ collection, id, trash: true, depth: 0, disableErrors: true } as never)) as { deletedAt?: string | null } | null)?.deletedAt ?? null
const exists = async (collection: Slug, id: number) => (await payload.count({ collection, where: { id: { equals: id } }, trash: true } as never)).totalDocs === 1

const ids: Record<string, number> = {}

beforeAll(async () => {
  payload = await getPayload({ config: await config })
  for (const role of ['admin', 'editor'] as const) {
    const email = `trashcenter-${role}-${stamp}@example.test`
    const password = `P-${stamp}-${role}`
    const u = await payload.create({ collection: 'users', data: { email, password, role } as never })
    created.push({ collection: 'users', id: u.id })
    tokens[role] = (await payload.login({ collection: 'users', data: { email, password } })).token!
    if (role === 'editor') editor = { ...u, collection: 'users' } as TypedUser
  }
  const k = (s: string) => `cop-merkez-${s}-${stamp}`
  ids.project = (await make('projects', { title: `Çöp proje ${stamp}`, slug: k('proje'), _status: 'published' })).id
  ids.liveProject = (await make('projects', { title: `Canlı proje ${stamp}`, slug: k('canli'), _status: 'published' })).id
  ids.guide = (await make('guides', { title: `Çöp yazı ${stamp}`, slug: k('yazi'), _status: 'draft' })).id
  ids.category = (await make('categories', { name: `Çöp kategori ${stamp}`, slug: k('kategori') })).id
  ids.tag = (await make('tags', { name: `Çöp etiket ${stamp}`, axis: 'type' })).id
  ids.reference = (await make('references', { name: `Çöp referans ${stamp}` })).id
  const buf = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 70, g: 80, b: 60 } } }).webp().toBuffer()
  const photo = await payload.create({
    collection: 'media',
    locale: 'tr',
    data: { seoFilename: k('foto'), title: `Çöp fotoğraf ${stamp}`, alt: `Ahşap ${stamp}`, status: 'approved' } as never,
    file: { data: buf, mimetype: 'image/webp', name: `${k('foto')}.webp`, size: buf.length },
    context: { skipAi: true },
  })
  created.push({ collection: 'media', id: photo.id })
  ids.photo = photo.id

  await seamTrash('projects', ids.project)
  await seamTrash('guides', ids.guide)
  await seamTrash('categories', ids.category)
  await payloadTrash('tags', ids.tag)
  await payloadTrash('references', ids.reference)
  await payloadTrash('media', ids.photo)
})

afterAll(async () => {
  for (const { collection, id } of created.reverse()) await payload.delete({ collection, id, trash: true } as never).catch(() => {})
})

const mine = (rows: TrashRow[]) => rows.filter((r) => Object.values(ids).includes(r.id) && r.title.includes(String(stamp)))

describe('listTrash (#292)', () => {
  it('returns only what is in the trash, of every content collection, with its Turkish type, newest first', async () => {
    const r = await listTrash(payload, editor, createFakeDateTimeProvider(new Date()))
    if (!r.ok) throw new Error(JSON.stringify(r.errors))
    for (const row of r.value) expect(row.deletedAt).toBeTruthy()
    const rows = mine(r.value)
    expect(rows.map((x) => [x.collection, x.kind, x.title]).sort()).toEqual(
      [
        ['categories', 'Kategori', `Çöp kategori ${stamp}`],
        ['guides', 'Yazı', `Çöp yazı ${stamp}`],
        ['media', 'Fotoğraf', `Çöp fotoğraf ${stamp}`],
        ['projects', 'Proje', `Çöp proje ${stamp}`],
        ['references', 'Referans', `Çöp referans ${stamp}`],
        ['tags', 'Etiket', `Çöp etiket ${stamp}`],
      ].sort(),
    )
    expect(r.value.some((x) => x.collection === 'projects' && x.id === ids.liveProject)).toBe(false)
    const times = r.value.map((x) => Date.parse(x.deletedAt))
    expect(times).toEqual([...times].sort((a, b) => b - a))
    // Only the photo has a thumbnail.
    expect(rows.find((x) => x.collection === 'media')?.thumb).toMatch(/\S/)
    expect(rows.filter((x) => x.thumb).map((x) => x.collection)).toEqual(['media'])
  })

  it('days left come from the stored deletedAt and the clock: 3 days later → 4 days left; past 7 days → today', async () => {
    const at = Date.parse((await deletedAt('projects', ids.project))!)
    const day = 86_400_000
    const row = async (now: number) => {
      const r = await listTrash(payload, editor, createFakeDateTimeProvider(new Date(now)))
      if (!r.ok) throw new Error(JSON.stringify(r.errors))
      return r.value.find((x) => x.collection === 'projects' && x.id === ids.project)!
    }
    expect((await row(at + 3 * day)).left).toBe('4 gün sonra silinecek')
    expect((await row(at + 6 * day + 1)).left).toBe('1 gün sonra silinecek')
    expect((await row(at + 7 * day)).left).toBe('Bugün silinecek')
  })
})

describe('restore and delete from the trash (#292)', () => {
  it('editor cannot delete anything in the trash for good (decision 86), whatever its collection', async () => {
    const all = [['projects', ids.project], ['guides', ids.guide], ['categories', ids.category], ['tags', ids.tag], ['references', ids.reference], ['media', ids.photo]] as const
    for (const [c, id] of all) {
      expect((await rest('editor', 'DELETE', `/${c}/${id}?trash=true`)).status, c).toBe(403)
      expect(await deletedAt(c, id), c).toBeTruthy()
    }
  })

  it('editor restores a tag and a reference through Payload PATCH ?trash=true (no drafts)', async () => {
    for (const c of ['tags', 'references'] as const) {
      const id = c === 'tags' ? ids.tag : ids.reference
      expect((await rest('editor', 'PATCH', `/${c}/${id}?trash=true`, { deletedAt: null })).status).toBe(200)
      expect(await deletedAt(c, id)).toBeNull()
    }
  })

  it('editor cannot delete for good nor empty the trash; admin can, and live documents stay', async () => {
    expect((await rest('editor', 'POST', '/trash/empty')).status).toBe(403)
    expect(await exists('guides', ids.guide)).toBe(true)

    expect((await rest('admin', 'DELETE', `/guides/${ids.guide}?trash=true`)).status).toBe(200)
    expect(await exists('guides', ids.guide)).toBe(false)

    const res = await rest('admin', 'POST', '/trash/empty')
    expect(res.status).toBe(200)
    expect(res.json.deleted).toBeGreaterThanOrEqual(3)
    for (const [c, id] of [['projects', ids.project], ['categories', ids.category], ['media', ids.photo]] as const) expect(await exists(c, id)).toBe(false)
    // Restored and live documents are not in the trash, so they stay.
    for (const [c, id] of [['projects', ids.liveProject], ['tags', ids.tag], ['references', ids.reference]] as const) expect(await exists(c, id)).toBe(true)
  })
})
