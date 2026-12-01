// #285: POST /api/media/bulk — staff only, ≤50 targets, per-photo report (done / skipped with reason / failed).
import { mkdirSync } from 'fs'
import os from 'os'
import path from 'path'
import { createLocalReq, getPayload, type Payload } from 'payload'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { mediaBulkEndpoint } from '@/endpoints/mediaBulk'

let payload: Payload
let staff: Record<string, unknown>
const IMG = path.join(os.tmpdir(), 'kefken-bulk', 'bulk.webp')
const created: { collection: 'media' | 'users' | 'categories'; id: number }[] = []
const SUGGESTION = { at: '2026-11-30T10:00:00.000Z' }

beforeAll(async () => {
  mkdirSync(path.dirname(IMG), { recursive: true })
  await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 140, g: 100, b: 70 } } }).webp().toFile(IMG)
  const { default: config } = await import('@/payload.config')
  payload = await getPayload({ config: await config })
  const email = `bulk-${Date.now()}@local.test`
  const user = await payload.create({ collection: 'users', data: { email, password: `pw-${Date.now()}`, name: 'Bulk', role: 'editor' } })
  created.push({ collection: 'users', id: user.id })
  staff = { ...user, collection: 'users' }
})
afterAll(async () => {
  for (const c of created.reverse()) await payload.delete({ collection: c.collection, id: c.id }).catch(() => {})
})

const post = async (user: unknown, body: unknown) => {
  const req = Object.assign(await createLocalReq({ user: user as never }, payload), {
    method: 'POST',
    body: {},
    headers: new Headers({ 'content-type': 'application/json' }),
    text: async () => JSON.stringify(body),
  })
  return mediaBulkEndpoint.handler(req as never)
}

async function photo(data: Record<string, unknown>) {
  const m = await payload.create({ collection: 'media', locale: 'tr', data, filePath: IMG, context: { skipAi: true } })
  created.push({ collection: 'media', id: m.id })
  return m
}
const statusOf = async (id: number) => (await payload.findByID({ collection: 'media', id, depth: 0 })).status

describe('POST /api/media/bulk (#285)', () => {
  it('refuses anyone who is not signed-in staff (401 / 403)', async () => {
    const m = await photo({ alt: 'Deck', aiSuggestion: SUGGESTION })
    expect((await post(null, { action: 'approve', ids: [m.id] })).status).toBe(401)
    expect((await post({ id: 999, collection: 'users', email: 'x@local.test' }, { action: 'approve', ids: [m.id] })).status).toBe(403)
    expect(await statusOf(m.id)).toBe('pending')
  })

  it('rejects 51 targets before touching any photo', async () => {
    const m = await photo({ alt: 'Deck', aiSuggestion: SUGGESTION })
    const ids = [m.id, ...Array.from({ length: 50 }, (_, i) => 900_000 + i)]
    const res = await post(staff, { action: 'approve', ids })
    expect([res.status, (await res.json()).code]).toEqual([400, 'Media.BulkTooMany'])
    expect(await statusOf(m.id)).toBe('pending')
  })

  it('"Tümünü onayla" approves the ready photos and skips the others with their reason', async () => {
    const ready = await photo({ alt: 'Bahçede iroko deck', aiSuggestion: SUGGESTION })
    const noText = await photo({ aiSuggestion: SUGGESTION })
    const aiBusy = await photo({ alt: 'Elle yazıldı' })
    const res = await post(staff, { action: 'approveReady', ids: [ready.id, noText.id, aiBusy.id, 987_654_321] })
    expect(res.status).toBe(200)
    const report = await res.json()
    expect(report.done).toEqual([ready.id])
    expect(report.failed).toEqual([])
    expect(report.skipped.map((s: { id: number; code: string }) => [s.id, s.code])).toEqual([
      [noText.id, 'Media.AltRequired'],
      [aiBusy.id, 'Media.NoAiSuggestion'],
      [987_654_321, 'Media.NotFound'],
    ])
    expect(report.skipped.every((s: { reason: string }) => s.reason.length > 0)).toBe(true)
    expect([await statusOf(ready.id), await statusOf(noText.id), await statusOf(aiBusy.id)]).toEqual(['approved', 'pending', 'pending'])
  })

  it('bulk Onayla approves a chosen photo whose text was typed by hand', async () => {
    const typed = await photo({ alt: 'Elle yazıldı' })
    const report = await (await post(staff, { action: 'approve', ids: [typed.id] })).json()
    expect(report.done).toEqual([typed.id])
    expect(await statusOf(typed.id)).toBe('approved')
  })

  it('hides and moves photos to another category; an unknown category is refused', async () => {
    const cat = await payload.create({ collection: 'categories', locale: 'tr', data: { name: `Toplu ${Date.now()}` } as never })
    created.push({ collection: 'categories', id: cat.id })
    const a = await photo({})
    const b = await photo({ alt: 'Pergola' })
    expect((await (await post(staff, { action: 'hide', ids: [a.id] })).json()).done).toEqual([a.id])
    expect(await statusOf(a.id)).toBe('hidden')
    expect((await (await post(staff, { action: 'category', ids: [a.id, b.id], category: cat.id })).json()).done).toEqual([a.id, b.id])
    for (const id of [a.id, b.id]) expect((await payload.findByID({ collection: 'media', id, depth: 0 })).category).toBe(cat.id)
    const bad = await post(staff, { action: 'category', ids: [a.id], category: 987_654_321 })
    expect([bad.status, (await bad.json()).code]).toEqual([400, 'Media.BulkCategoryNotFound'])
  })

  it('#286: an editor trashes photos (server time) and restores them; a photo already there is skipped', async () => {
    const a = await photo({ alt: 'Deck', status: 'approved' })
    const b = await photo({})
    const before = Date.now()
    const trashed = await (await post(staff, { action: 'trash', ids: [a.id, b.id] })).json()
    expect(trashed).toEqual({ done: [a.id, b.id], skipped: [], failed: [] })
    for (const id of [a.id, b.id]) {
      const doc = await payload.findByID({ collection: 'media', id, depth: 0, trash: true })
      expect(Date.parse(doc.deletedAt!)).toBeGreaterThanOrEqual(before - 1000)
    }
    // Out of every normal read now.
    expect((await payload.find({ collection: 'media', where: { id: { in: [a.id, b.id] } }, depth: 0 })).totalDocs).toBe(0)
    const again = await (await post(staff, { action: 'trash', ids: [a.id] })).json()
    expect(again.skipped.map((s: { id: number; code: string }) => [s.id, s.code])).toEqual([[a.id, 'Media.AlreadyTrashed']])

    const restored = await (await post(staff, { action: 'restore', ids: [a.id, b.id] })).json()
    expect(restored).toEqual({ done: [a.id, b.id], skipped: [], failed: [] })
    const back = await payload.findByID({ collection: 'media', id: a.id, depth: 0 })
    expect([back.deletedAt ?? null, back.status]).toEqual([null, 'approved'])
    const notTrashed = await (await post(staff, { action: 'restore', ids: [a.id] })).json()
    expect(notTrashed.skipped.map((s: { id: number; code: string }) => [s.id, s.code])).toEqual([[a.id, 'Media.NotTrashed']])
  })
})
