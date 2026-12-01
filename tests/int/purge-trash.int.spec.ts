// #280 (decision 69): the purgeTrash job deletes for good what has been in the trash for more than 7 days (server time),
// media last. The existing delete chain runs: the storage plugin deletes the objects (local S3, real), the CDN purge
// goes out (Cloudflare faked at global fetch) and a legacy photo keeps its tombstone (decision 71).
// The fake clock at T+7d also sweeps other suites' trashed photos in this DB: assertions are on this file's ids only.
import { HeadObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { createLocalReq, getPayload, type Payload } from 'payload'
import sharp from 'sharp'
import { createFakeDateTimeProvider } from 'tsentials/time'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { runPurgeTrash } from '@/jobs/purgeTrash'
import { moveToTrash } from '@/lib/trash/move'
import { purgeOrder } from '@/lib/trash/purge'
import config from '@/payload.config'

let payload: Payload
const stamp = Date.now()
const mediaIds: number[] = []
const seedKeys: string[] = []
const BASE = process.env.MEDIA_PUBLIC_URL!
const HOUR = 3_600_000
const DAY = 24 * HOUR

const s3 = new S3Client({
  endpoint: process.env.S3_ENDPOINT,
  region: process.env.S3_REGION || 'auto',
  forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! },
})
const stored = (url: string) =>
  s3.send(new HeadObjectCommand({ Bucket: process.env.S3_BUCKET!, Key: decodeURIComponent(url.slice(BASE.length + 1)) })).then(() => true, () => false)
const urlOf = (doc: { filename?: string | null; prefix?: string | null }) => [BASE, doc.prefix, doc.filename].filter(Boolean).join('/')

const purged: string[] = []
const realFetch = globalThis.fetch
vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
  const url = input instanceof Request ? input.url : String(input)
  if (!url.startsWith('https://api.cloudflare.com/')) return realFetch(input, init)
  purged.push(...(JSON.parse(String(init?.body)).files as string[]))
  return Response.json({ success: true, errors: [], result: { id: 'x' } })
})

let n = 0
async function photo(seedKey?: string) {
  const k = `int-purge-${stamp}-${++n}`
  const data = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 40 + n, g: 80, b: 60 } } }).webp().toBuffer()
  const doc = await payload.create({
    collection: 'media',
    locale: 'tr',
    data: { title: `Çöp ${k}`, alt: `Ahşap ${k}`, ...(seedKey ? { seedKey, seoFilename: k } : {}) } as never,
    file: { data, mimetype: 'image/webp', name: `${k}.webp`, size: data.length },
    context: { skipAi: true },
  })
  mediaIds.push(doc.id)
  return doc
}
/** Trashes through the normal path; returns the server-written trash time. */
async function trash(id: number) {
  await payload.update({ collection: 'media', id, data: { deletedAt: new Date().toISOString() } })
  const doc = await payload.findByID({ collection: 'media', id, trash: true, depth: 0 })
  return Date.parse(doc.deletedAt!)
}
const exists = async (id: number) => (await payload.find({ collection: 'media', where: { id: { equals: id } }, trash: true, depth: 0 })).totalDocs === 1
const at = (ms: number) => createFakeDateTimeProvider(new Date(ms))
const tombstoneOf = async (seedKey: string) => (await payload.find({ collection: 'legacy-tombstones', where: { seedKey: { equals: seedKey } }, depth: 0 })).docs[0]

beforeAll(async () => {
  process.env.CLOUDFLARE_ZONE_ID = 'test-zone'
  process.env.CLOUDFLARE_PURGE_TOKEN = 'test-token'
  payload = await getPayload({ config: await config })
})
afterAll(async () => {
  for (const id of mediaIds) await payload.delete({ collection: 'media', id, trash: true }).catch(() => {})
  await payload.delete({ collection: 'legacy-tombstones', where: { seedKey: { in: seedKeys } } }).catch(() => {})
  delete process.env.CLOUDFLARE_ZONE_ID
  delete process.env.CLOUDFLARE_PURGE_TOKEN
})

describe('purgeTrash', () => {
  it('keeps a photo trashed 6 d 23 h ago, deletes it at 7 d 1 h, never touches a live photo', async () => {
    const live = await photo()
    const trashed = await photo()
    const t = await trash(trashed.id)

    await runPurgeTrash(payload, at(t + 6 * DAY + 23 * HOUR))
    expect(await exists(trashed.id)).toBe(true)
    expect(await exists(live.id)).toBe(true)

    // Regression guard: without `trash: true` Payload filters trashed docs out (trashed survives); without the deletedAt
    // condition the live photo goes too.
    await runPurgeTrash(payload, at(t + 7 * DAY + HOUR))
    expect(await exists(trashed.id)).toBe(false)
    expect(await exists(live.id)).toBe(true)
  })

  it('finds every trash collection with trash: true and a deletedAt cutoff, media last, and deletes each doc by id', async () => {
    const doc = await photo()
    const t = await trash(doc.id)
    const find = vi.spyOn(payload, 'find')
    const del = vi.spyOn(payload, 'delete')
    try {
      // Relative to the real trash time: a fixed date stops covering the doc once the wall clock passes it.
      const now = t + 7 * DAY + HOUR
      await runPurgeTrash(payload, at(now))
      const finds = find.mock.calls.map(([a]) => a as { collection: string; trash?: boolean; where?: unknown })
      expect(finds.map((c) => c.collection)).toEqual(purgeOrder(payload.config.collections))
      for (const c of finds) {
        expect(c.trash).toBe(true)
        expect(c.where).toEqual({ deletedAt: { less_than: new Date(t + HOUR).toISOString() } })
      }
      const dels = del.mock.calls.map(([a]) => a as { collection: string; id?: unknown; trash?: boolean })
      expect(dels).toContainEqual(expect.objectContaining({ collection: 'media', id: doc.id, trash: true }))
      for (const c of dels) expect(c.id).toBeDefined()
    } finally {
      find.mockRestore()
      del.mockRestore()
    }
  })

  it('a doc that fails to delete stays in the trash; the others still go', async () => {
    const [bad, good] = [await photo(), await photo()]
    const t = await trash(bad.id)
    await trash(good.id)
    const original = payload.delete.bind(payload)
    const del = vi.spyOn(payload, 'delete').mockImplementation(((args: { id?: unknown }) =>
      args.id === bad.id ? Promise.reject(new Error('db down')) : original(args as never)) as never)
    try {
      await runPurgeTrash(payload, at(t + 7 * DAY + HOUR))
    } finally {
      del.mockRestore()
    }
    expect(await exists(bad.id)).toBe(true)
    expect(await exists(good.id)).toBe(false)
  })

  it('removes the files from storage and purges their CDN URLs', async () => {
    const doc = await photo()
    const url = urlOf(doc)
    await vi.waitFor(() => expect(purged).toContain(url)) // the upload's own purge (#216)
    purged.length = 0
    expect(await stored(url)).toBe(true)

    const t = await trash(doc.id)
    await runPurgeTrash(payload, at(t + 7 * DAY + HOUR))
    expect(await stored(url)).toBe(false)
    await vi.waitFor(() => expect(purged).toContain(url))
  })

  it('a purged legacy photo keeps its tombstone; one without a tombstone gets it on the way out', async () => {
    const [a, b] = [`korkuluk-ve-cit/int-purge-${stamp}-a.webp`, `korkuluk-ve-cit/int-purge-${stamp}-b.webp`]
    seedKeys.push(a, b)
    const pa = await photo(a)
    const pb = await photo(b)
    const ta = await trash(pa.id)
    await trash(pb.id)
    expect(await tombstoneOf(a)).toBeDefined()
    await payload.delete({ collection: 'legacy-tombstones', where: { seedKey: { equals: b } } })

    await runPurgeTrash(payload, at(ta + 7 * DAY + HOUR))
    expect(await exists(pa.id)).toBe(false)
    expect(await exists(pb.id)).toBe(false)
    expect(await tombstoneOf(a)).toMatchObject({ seedKey: a })
    expect(await tombstoneOf(b)).toMatchObject({ seedKey: b })
  })

  it('#281: categories and tags are purged before media, on the same 7-day rule', async () => {
    // Config order (payload.config.ts collections), media moved last (#282 adds the five content collections).
    expect(purgeOrder(payload.config.collections)).toEqual(['categories', 'tags', 'projects', 'references', 'pages', 'guides', 'regions', 'media'])
    const cat = await payload.create({ collection: 'categories', locale: 'tr', data: { name: `Çöp kategori ${stamp}`, _status: 'published' }, context: { skipAi: true } })
    const tag = await payload.create({ collection: 'tags', locale: 'tr', data: { name: `Çöp etiket ${stamp}`, axis: 'wood' } })
    const req = await createLocalReq({}, payload)
    const r = await moveToTrash({ req, collection: 'categories', id: cat.id })
    if (!r.ok) throw new Error(JSON.stringify(r.errors))
    await payload.update({ collection: 'tags', id: tag.id, data: { deletedAt: new Date().toISOString() } })
    const t = Date.parse(r.value.deletedAt)
    const left = async () => [
      (await payload.count({ collection: 'categories', where: { id: { equals: cat.id } }, trash: true })).totalDocs,
      (await payload.count({ collection: 'tags', where: { id: { equals: tag.id } }, trash: true })).totalDocs,
    ]
    try {
      await runPurgeTrash(payload, at(t + 6 * DAY + 23 * HOUR))
      expect(await left()).toEqual([1, 1])
      await runPurgeTrash(payload, at(t + 7 * DAY + HOUR))
      expect(await left()).toEqual([0, 0])
    } finally {
      await payload.delete({ collection: 'categories', id: cat.id, trash: true }).catch(() => {})
      await payload.delete({ collection: 'tags', id: tag.id, trash: true }).catch(() => {})
    }
  })

  it('#282: projects, references, pages, guides and regions follow the same 7-day rule', async () => {
    const req = await createLocalReq({}, payload)
    const drafted = ['projects', 'pages', 'guides', 'regions'] as const
    const docs: { collection: (typeof drafted)[number] | 'references'; id: number }[] = []
    for (const collection of drafted) {
      const field = collection === 'regions' ? 'name' : 'title'
      const d = await payload.create({ collection, locale: 'tr', data: { [field]: `Çöp ${collection} ${stamp}`, _status: 'published' } as never, context: { skipAi: true } })
      docs.push({ collection, id: d.id })
      const r = await moveToTrash({ req, collection, id: d.id })
      if (!r.ok) throw new Error(JSON.stringify(r.errors))
    }
    const ref = await payload.create({ collection: 'references', data: { name: `Çöp referans ${stamp}` } })
    docs.push({ collection: 'references', id: ref.id })
    await payload.update({ collection: 'references', id: ref.id, data: { deletedAt: new Date().toISOString() } })
    // The latest trash time of the five: the 6 d 23 h run must keep every one of them.
    const times = await Promise.all(docs.map(async ({ collection, id }) => Date.parse((await payload.findByID({ collection, id, trash: true, depth: 0 })).deletedAt!)))
    const [first, last] = [Math.min(...times), Math.max(...times)]
    const left = async () => Promise.all(docs.map(async ({ collection, id }) => (await payload.count({ collection, where: { id: { equals: id } }, trash: true })).totalDocs))
    try {
      await runPurgeTrash(payload, at(first + 6 * DAY + 23 * HOUR))
      expect(await left()).toEqual([1, 1, 1, 1, 1])
      await runPurgeTrash(payload, at(last + 7 * DAY + HOUR))
      expect(await left()).toEqual([0, 0, 0, 0, 0])
    } finally {
      for (const { collection, id } of docs) await payload.delete({ collection, id, trash: true } as never).catch(() => {})
    }
  })

  it('is a registered task on a daily 03:30 schedule', async () => {
    const task = payload.config.jobs.tasks?.find((t) => t.slug === 'purgeTrash')
    expect(task?.schedule).toEqual([{ cron: '30 3 * * *', queue: 'default' }])
    const doc = await photo()
    await trash(doc.id)
    const job = await payload.jobs.queue({ task: 'purgeTrash', input: {} })
    await payload.jobs.runByID({ id: job.id })
    expect(await exists(doc.id)).toBe(true) // trashed just now: 7 days to go
  })
})
