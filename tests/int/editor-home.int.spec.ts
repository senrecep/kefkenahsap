// #291: the editor home counters. Same rules as Fotoğraflar (pending pill, "Hazırlanamadı" badge) and the leads list;
// photos in the trash are never counted. Deltas against a baseline, so rows from other specs do not matter.
import { getPayload, type Payload, type TypedUser } from 'payload'
import sharp from 'sharp'
import { createFakeDateTimeProvider } from 'tsentials/time'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { budgetUsedPct, homeCounts } from '@/components/admin/kolay/homeData'
import { AI_STALL_MS } from '@/lib/media/galeri'
import config from '@/payload.config'

let payload: Payload
const stamp = Date.now()
const mediaIds: number[] = []
const leadIds: number[] = []
let editor: TypedUser

let n = 0
async function photo(data: Record<string, unknown>) {
  const k = `int-home-${stamp}-${++n}`
  const buf = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 90, g: 80, b: 60 } } }).webp().toBuffer()
  const doc = await payload.create({
    collection: 'media',
    locale: 'tr',
    data: { seoFilename: k, title: `Ana sayfa ${k}`, ...data } as never,
    file: { data: buf, mimetype: 'image/webp', name: `${k}.webp`, size: buf.length },
    context: { skipAi: true },
  })
  mediaIds.push(doc.id)
  return doc
}
const lead = async (status: 'new' | 'contacted') => {
  const doc = await payload.create({ collection: 'leads', data: { name: `Ev sahibi ${stamp}`, phone: '905321112233', consentKvkk: true, status } })
  leadIds.push(doc.id)
}

beforeAll(async () => {
  payload = await getPayload({ config: await config })
  const u = await payload.create({ collection: 'users', data: { email: `home-editor-${stamp}@example.test`, password: 'Parola-12345!', role: 'editor' } as never })
  editor = { ...u, collection: 'users' } as TypedUser
})

afterAll(async () => {
  if (mediaIds.length) await payload.delete({ collection: 'media', where: { id: { in: mediaIds } }, trash: true })
  if (leadIds.length) await payload.delete({ collection: 'leads', where: { id: { in: leadIds } } })
  if (editor) await payload.delete({ collection: 'users', id: editor.id })
})

describe('homeCounts (#291)', () => {
  it('counts pending photos, failed AI preparations and new leads, never the trash', async () => {
    const now = createFakeDateTimeProvider(new Date())
    // The quiet photo below counts as failed once no save has touched it for AI_STALL_MS (the badge's rule).
    const later = createFakeDateTimeProvider(new Date(Date.now() + AI_STALL_MS + 60_000))
    const before = await homeCounts(payload, editor, now)
    const beforeLater = await homeCounts(payload, editor, later)

    const failed = await photo({ status: 'pending', aiFailure: { error: 'model' } })
    await photo({ status: 'pending', alt: 'Bahçede iroko deck' }) // has a tarif: waits for approval, not failed
    const quiet = await photo({ status: 'pending' }) // no suggestion yet: "hazırlıyor" until the stall time
    await photo({ status: 'approved', alt: 'Teras pergola' })
    await lead('new')
    await lead('contacted')

    expect(await homeCounts(payload, editor, now)).toEqual({ pending: before.pending + 3, failed: before.failed + 1, leads: before.leads + 1 })
    expect((await homeCounts(payload, editor, later)).failed).toBe(beforeLater.failed + 2)

    await payload.update({ collection: 'media', id: failed.id, data: { deletedAt: new Date().toISOString() } as never, context: { skipAi: true } })
    await payload.update({ collection: 'media', id: quiet.id, data: { deletedAt: new Date().toISOString() } as never, context: { skipAi: true } })
    const trashed = await homeCounts(payload, editor, later)
    expect(trashed).toEqual({ pending: before.pending + 1, failed: beforeLater.failed, leads: before.leads + 1 })
  })
})

describe('budgetUsedPct (#291)', () => {
  it("returns this month's spend as a share of the budget, 100 at a zero budget, null with no limit", async () => {
    const settings = await payload.findGlobal({ slug: 'aiSettings', depth: 0 })
    const clock = createFakeDateTimeProvider(new Date())
    let rowId: number | undefined
    try {
      await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 1000 } as never })
      const before = await budgetUsedPct(payload, clock)
      rowId = (await payload.create({ collection: 'ai-usage', data: { task: 'tagImage', costUsd: 1, ok: true } })).id
      const after = await budgetUsedPct(payload, clock)
      // 1 USD of a 1000 USD budget = 0.1 points, whatever else this month already spent
      expect((after ?? NaN) - (before ?? NaN)).toBeCloseTo(0.1, 5)
      await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 0 } as never })
      expect(await budgetUsedPct(payload, clock)).toBe(100)
      await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: null } as never })
      expect(await budgetUsedPct(payload, clock)).toBeNull()
    } finally {
      if (rowId) await payload.delete({ collection: 'ai-usage', id: rowId })
      await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: settings.monthlyBudgetUsd ?? null } as never })
    }
  })
})
