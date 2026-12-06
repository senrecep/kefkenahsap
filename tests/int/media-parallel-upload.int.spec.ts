// #288: Fotoğraflar uploads run in parallel. Ten uploads at once into one category keep a distinct site order each, and
// their AI suggestions run under the #272 per-round cap and the #268 atomic budget reservation. Real Postgres; the model
// is the deterministic fake (AI_FAKE_PROVIDER=1, vitest.setup.ts).
import { mkdirSync } from 'fs'
import os from 'os'
import path from 'path'
import { getPayload, type Payload } from 'payload'
import sharp from 'sharp'
import { SystemDateTimeProvider } from 'tsentials/time'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { fakeHooks } from '@/ai/fake'
import { monthSpentUsd } from '@/ai/reserve'
import { JOB_QUEUES } from '@/jobs/kick'

const IMG = path.join(os.tmpdir(), 'kefken-ai', 'parallel.webp')
const stamp = Date.now()
let payload: Payload
let categoryId: number
const mediaIds: number[] = []

const upload = () => payload.create({ collection: 'media', data: { category: categoryId }, filePath: IMG })
const usageOf = (ids: number[]) =>
  payload.find({ collection: 'ai-usage', where: { docRef: { in: ids.map((id) => `media:${id}`) } }, pagination: false, depth: 0 })

beforeAll(async () => {
  mkdirSync(path.dirname(IMG), { recursive: true })
  await sharp({ create: { width: 400, height: 300, channels: 3, background: { r: 150, g: 110, b: 70 } } }).webp().toFile(IMG)
  const { default: config } = await import('@/payload.config')
  payload = await getPayload({ config: await config })
  categoryId = (await payload.create({ collection: 'categories', locale: 'tr', data: { name: `Paralel ${stamp}` } })).id
  // Jobs other int files left on the queues would take round slots and spend budget here.
  await payload.delete({ collection: 'payload-jobs', where: { taskSlug: { in: ['tagImage', 'translateMedia', 'translateDoc', 'seoRename'] }, completedAt: { exists: false } } })
})
afterAll(async () => {
  fakeHooks.beforeAnswer = undefined
  if (mediaIds.length) {
    await payload.delete({ collection: 'ai-usage', where: { docRef: { in: mediaIds.map((id) => `media:${id}`) } } })
    await payload.delete({ collection: 'media', where: { id: { in: mediaIds } } })
  }
  await payload.delete({ collection: 'categories', id: categoryId })
  await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 10 } })
})

describe('parallel uploads (#288)', () => {
  it('10 uploads of one file name at once (phones name every photo image.jpg): each gets its own file name and site-order key', async () => {
    const docs = await Promise.all(Array.from({ length: 10 }, upload))
    mediaIds.push(...docs.map((d) => d.id))
    const stored = await payload.find({ collection: 'media', where: { id: { in: docs.map((d) => d.id) } }, pagination: false, depth: 0 })
    const keys = stored.docs.map((d) => d._media_media_order)
    expect(keys.every(Boolean)).toBe(true)
    expect(new Set(keys).size).toBe(10)
    expect(new Set(stored.docs.map((d) => d.filename)).size).toBe(10)
  })

  it('their 10 AI suggestions, run at the job round limit: never more paid calls at once than the budget holds, never past it', async () => {
    const defaultLimit = JOB_QUEUES.find((q) => q.queue === 'default')!.limit
    const ids = mediaIds.slice(0, 10)
    expect(ids).toHaveLength(10)

    // One run measures what a tagImage call reserves (the row holds its estimate while the model works).
    const probe = await upload()
    mediaIds.push(probe.id)
    await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 1000, tagImage: [] } })
    let estimate = 0
    fakeHooks.beforeAnswer = async () => {
      estimate = (await usageOf([probe.id])).docs.find((d) => d.state === 'reserved')?.costUsd ?? 0
    }
    await payload.jobs.queue({ task: 'tagImage', input: { mediaId: String(probe.id) } })
    await payload.jobs.run({ queue: 'default', limit: 1 })
    expect(estimate).toBeGreaterThan(0)

    // Room for 3.5 reservations: at most 3 calls are ever paid for at once, whatever order the parallel jobs land in. A
    // settled call frees the rest of its estimate, so a later round can fit more; the month total still stays in budget.
    const budgetUsd = (await monthSpentUsd(payload, SystemDateTimeProvider)) + 3.5 * estimate
    await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: budgetUsd } })
    let inFlight = 0
    let peak = 0
    fakeHooks.beforeAnswer = async () => {
      peak = Math.max(peak, ++inFlight)
      await new Promise((r) => setTimeout(r, 200))
      inFlight--
    }
    for (const id of ids) await payload.jobs.queue({ task: 'tagImage', input: { mediaId: String(id) } })
    // The job kick's round: the default queue at its own limit, until nothing is left (src/jobs/kick.ts).
    for (let round = 0; round < 10; round++) {
      const left = await payload.count({ collection: 'payload-jobs', where: { taskSlug: { equals: 'tagImage' }, completedAt: { exists: false }, hasError: { not_equals: true } } })
      if (!left.totalDocs) break
      await payload.jobs.run({ queue: 'default', limit: defaultLimit })
    }

    expect(defaultLimit).toBeGreaterThan(3)
    expect(peak).toBe(3)
    expect(await monthSpentUsd(payload, SystemDateTimeProvider)).toBeLessThanOrEqual(budgetUsd)
    const media = (await payload.find({ collection: 'media', where: { id: { in: ids } }, pagination: false, depth: 0, locale: 'tr' })).docs
    const suggested = media.filter((m) => m.aiSuggestion).length
    const refused = media.map((m) => (m.aiFailure as { code?: string } | null)?.code).filter(Boolean)
    // Every photo ends in a visible state (#216): a suggestion, or the budget refusal the card offers "Tekrar dene" for.
    expect(suggested + refused.length).toBe(10)
    expect(refused.length).toBeGreaterThan(0)
    expect(new Set(refused)).toEqual(new Set(['AI.BudgetInsufficient']))
    expect((await usageOf(ids)).docs.filter((d) => d.state === 'settled')).toHaveLength(suggested)
  })
})
