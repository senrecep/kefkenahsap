// #268: the monthly AI budget is reserved atomically (advisory lock, own short transaction) before every model call,
// then settled at the real cost. Real Postgres; the model is a mock (no network).
import { createLocalReq, getPayload, type Payload, type PayloadRequest } from 'payload'
import { MockLanguageModelV4 } from 'ai/test'
import { Result } from 'tsentials/result'
import { createFakeDateTimeProvider, SystemDateTimeProvider } from 'tsentials/time'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { draftDocument } from '@/ai/draft/run'
import { fakeHooks } from '@/ai/fake'
import { budgetedRun, monthSpentUsd, releaseStuckReservations, reserveBudget, RESERVATION_TTL_MS } from '@/ai/reserve'

const stamp = Date.now()
const docRef = `budget-test:${stamp}`
let payload: Payload
let req: PayloadRequest
let userId: number
const cleanup: { collection: 'guides' | 'users'; id: number }[] = []

const usageRows = () => payload.find({ collection: 'ai-usage', where: { docRef: { equals: docRef } }, pagination: false, depth: 0 })

/** A model that answers `{"title":"ok"}` at a reported cost, optionally only once `gate` resolves; counts its calls. */
function model(costUsd: number, gate?: Promise<void>) {
  return new MockLanguageModelV4({
    doGenerate: async () => {
      await gate
      return {
        content: [{ type: 'text', text: '{"title":"ok"}' }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } },
        warnings: [],
        providerMetadata: { openrouter: { usage: { cost: costUsd } } },
      }
    },
  })
}
// 1e-3 $ per input token, output free: the estimate is easy to compute by hand.
const prices = new Map([['m', { prompt: 1e-3, completion: 0 }]])
// 'x' × 400 → 100 input tokens × 1e-3 = 0.1 $ per reservation; output priced at 0.
const args = (m: MockLanguageModelV4) => ({ chain: ['m'], getModel: () => m, schema: z.object({ title: z.string() }), system: 'x'.repeat(400), maxOutputTokens: 10, prices })
const ESTIMATE = 0.1

beforeAll(async () => {
  const { default: config } = await import('@/payload.config')
  payload = await getPayload({ config: await config })
  const editor = await payload.create({ collection: 'users', data: { email: `ai-bud-${stamp}@test.local`, password: 'x-strong-pass', name: 'Editör', role: 'editor' } })
  userId = editor.id
  cleanup.push({ collection: 'users', id: editor.id })
  req = await createLocalReq({ user: { ...editor, collection: 'users' } }, payload)
})
afterAll(async () => {
  await payload.delete({ collection: 'ai-usage', where: { docRef: { equals: docRef } } })
  for (const c of cleanup.reverse()) {
    await payload.delete({ collection: 'ai-usage', where: { docRef: { equals: `${c.collection}:${c.id}` } } }).catch(() => {})
    await payload.delete({ collection: c.collection, id: c.id }).catch(() => {})
  }
  await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 10 } })
})

describe('reserveBudget (#268)', () => {
  it('10 at once, room for 3: exactly 3 get a reservation, the rest are refused', async () => {
    const budgetUsd = (await monthSpentUsd(payload, SystemDateTimeProvider)) + 3.5 * ESTIMATE
    const results = await Promise.all(
      Array.from({ length: 10 }, () => reserveBudget(payload, { task: 'translate', source: 'button', docRef, estimateUsd: ESTIMATE, budgetUsd, clock: SystemDateTimeProvider })),
    )
    expect(results.filter(Result.isSuccess)).toHaveLength(3)
    expect(results.filter(Result.isFailure).map((r) => r.errors[0]?.code)).toEqual(Array(7).fill('AI.BudgetInsufficient'))
    const rows = (await usageRows()).docs
    expect(rows).toHaveLength(3)
    expect(rows.every((r) => r.state === 'reserved' && r.costUsd === ESTIMATE && r.source === 'button')).toBe(true)
    await payload.delete({ collection: 'ai-usage', where: { docRef: { equals: docRef } } })
  })

  it('the lock is released before the model call: a second reservation goes through while the first call is running', async () => {
    let open!: () => void
    const gate = new Promise<void>((r) => (open = r))
    const first = budgetedRun(payload, { task: 'translate', source: 'button', docRef, budgetUsd: null }, args(model(0.05, gate)))
    await vi.waitFor(async () => expect((await usageRows()).docs.some((d) => d.state === 'reserved')).toBe(true))
    const timeout = new Promise<'blocked'>((r) => setTimeout(() => r('blocked'), 5_000))
    const second = await Promise.race([reserveBudget(payload, { task: 'translate', source: 'job', docRef, estimateUsd: ESTIMATE, budgetUsd: null, clock: SystemDateTimeProvider }), timeout])
    expect(second !== 'blocked' && Result.isSuccess(second)).toBe(true)
    open()
    expect(Result.isSuccess(await first)).toBe(true)
    await payload.delete({ collection: 'ai-usage', where: { docRef: { equals: docRef } } })
  })

  it('settle writes the real cost, the user and source, and logs the estimate-vs-actual difference', async () => {
    const info = vi.spyOn(payload.logger, 'info')
    const r = await budgetedRun(payload, { task: 'translate', source: 'button', docRef, userId, budgetUsd: null }, args(model(0.03)))
    expect(Result.isSuccess(r)).toBe(true)
    const [row] = (await usageRows()).docs
    expect(row).toMatchObject({ state: 'settled', ok: true, costUsd: 0.03, model: 'm', source: 'button', user: userId })
    // Reserved 0.1, spent 0.03: 0.07 under the estimate.
    expect(info).toHaveBeenCalledWith(expect.objectContaining({ usageId: row!.id, estimateUsd: ESTIMATE, costUsd: 0.03, diffUsd: expect.closeTo(-0.07, 9) }), expect.any(String))
    info.mockRestore()
    await payload.delete({ collection: 'ai-usage', where: { docRef: { equals: docRef } } })
  })

  it('a failed settle write never loses the paid output: the run still succeeds and the row stays reserved for the TTL sweep', async () => {
    const spy = vi.spyOn(payload, 'update').mockImplementationOnce(() => Promise.reject(new Error('db down')))
    const error = vi.spyOn(payload.logger, 'error')
    try {
      const r = await budgetedRun(payload, { task: 'translate', source: 'job', docRef, budgetUsd: null }, args(model(0.03)))
      expect(Result.isSuccess(r) && r.value.output).toEqual({ title: 'ok' })
      expect((await usageRows()).docs).toMatchObject([{ state: 'reserved', costUsd: ESTIMATE }])
      expect(error).toHaveBeenCalled()
    } finally {
      spy.mockRestore()
      error.mockRestore()
    }
    await payload.delete({ collection: 'ai-usage', where: { docRef: { equals: docRef } } })
  })

  it('a reservation left behind by a dead process is settled at its estimate after 15 minutes, not before', async () => {
    const clock = createFakeDateTimeProvider(new Date())
    const res = await reserveBudget(payload, { task: 'tagImage', source: 'job', docRef, estimateUsd: ESTIMATE, budgetUsd: null, clock })
    if (!res.ok) throw new Error('reservation failed')
    clock.advance(RESERVATION_TTL_MS - 60_000)
    await releaseStuckReservations(payload, clock)
    expect((await payload.findByID({ collection: 'ai-usage', id: res.value.id })).state).toBe('reserved')
    clock.advance(2 * 60_000)
    expect(await releaseStuckReservations(payload, clock)).toBeGreaterThanOrEqual(1)
    // The call may have been billed: the worst case stays counted, so the budget is never given back by a crash.
    expect(await payload.findByID({ collection: 'ai-usage', id: res.value.id })).toMatchObject({ state: 'settled', ok: false, costUsd: ESTIMATE })
    await payload.delete({ collection: 'ai-usage', where: { docRef: { equals: docRef } } })
  })

  it('a budget too small for the call: the model is never called (fake provider, real draft path)', async () => {
    const g = await payload.create({ collection: 'guides', locale: 'tr', data: { title: `Bütçe ${stamp}` } })
    cleanup.push({ collection: 'guides', id: g.id })
    let calls = 0
    fakeHooks.beforeAnswer = async () => void calls++
    await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: (await monthSpentUsd(payload, SystemDateTimeProvider)) + 0.000001 } })
    try {
      const r = await draftDocument({ payload, req, collection: 'guides', id: g.id, notes: ['Not'], mediaIds: [], settings: await payload.findGlobal({ slug: 'aiSettings' }) })
      expect(Result.isFailure(r) && r.errors[0]?.code).toBe('AI.BudgetInsufficient')
      expect(calls).toBe(0)
      expect((await payload.find({ collection: 'ai-usage', where: { docRef: { equals: `guides:${g.id}` } } })).totalDocs).toBe(0)
    } finally {
      fakeHooks.beforeAnswer = undefined
      await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 1000 } })
    }
  })
})
