// #271: the owner gets an e-mail at 80 % and 100 % of the monthly AI budget, once per month and threshold.
// Real Postgres; the model is a mock and Resend is a spy on payload.sendEmail. The clock sits in 2099 so this month's
// spend is only what these tests reserve.
import { createLocalReq, getPayload, type Payload } from 'payload'
import { MockLanguageModelV4 } from 'ai/test'
import { Result } from 'tsentials/result'
import { createFakeDateTimeProvider } from 'tsentials/time'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { z } from 'zod'

import { budgetedRun } from '@/ai/reserve'

const stamp = Date.now()
const docRef = `budget-alert-test:${stamp}`
const OWNER = 'sahip@test.local'
let payload: Payload
let send: MockInstance<Payload['sendEmail']>
let adminId: number

let calls = 0
/** A model that answers `{"title":"ok"}` at a reported cost; counts its calls. */
const model = (costUsd: number) =>
  new MockLanguageModelV4({
    doGenerate: async () => {
      calls++
      return {
        content: [{ type: 'text', text: '{"title":"ok"}' }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } },
        warnings: [],
        providerMetadata: { openrouter: { usage: { cost: costUsd } } },
      }
    },
  })
// 'x' × 400 → 100 input tokens × 1e-3 $ = 0.1 $ reserved per call; the settled cost is what the mock reports.
const prices = new Map([['m', { prompt: 1e-3, completion: 0 }]])
const BUDGET = 1
const run = (costUsd: number, clock: ReturnType<typeof createFakeDateTimeProvider>) =>
  budgetedRun(
    payload,
    { task: 'translate', source: 'job', docRef, budgetUsd: BUDGET, clock },
    { chain: ['m'], getModel: () => model(costUsd), schema: z.object({ title: z.string() }), system: 'x'.repeat(400), maxOutputTokens: 10, prices },
  )
const sent = () => send.mock.calls.map(([m]) => (m as { subject: string }).subject)
const alertsSent = async () => ((await payload.findGlobal({ slug: 'aiSettings', depth: 0 })).alertsSent ?? {}) as Record<string, string>

beforeAll(async () => {
  const { default: config } = await import('@/payload.config')
  payload = await getPayload({ config: await config })
  const admin = await payload.create({ collection: 'users', data: { email: `ai-alert-${stamp}@test.local`, password: 'x-strong-pass', name: 'Yönetici', role: 'admin' } })
  adminId = admin.id
})
beforeEach(() => {
  vi.stubEnv('RESEND_API_KEY', 're_test')
  vi.stubEnv('LEADS_NOTIFY_EMAIL', OWNER)
  send = vi.spyOn(payload, 'sendEmail').mockResolvedValue(undefined)
  calls = 0
})
afterEach(async () => {
  vi.unstubAllEnvs()
  send.mockRestore()
  await payload.delete({ collection: 'ai-usage', where: { docRef: { equals: docRef } } })
})
afterAll(async () => {
  // Drop only the 2099 keys these tests claimed.
  await payload.db.drizzle.execute(`UPDATE "ai_settings" SET "alerts_sent" = (SELECT COALESCE(jsonb_object_agg(k, v), '{}'::jsonb) FROM jsonb_each("alerts_sent") AS e(k, v) WHERE k NOT LIKE '2099-%')`)
  await payload.delete({ collection: 'users', id: adminId })
})

describe('monthly budget alerts (#271)', () => {
  it('79 % → no e-mail; 81 % → one; crossing again the same month → none; a new month → again', async () => {
    const clock = createFakeDateTimeProvider(new Date('2099-03-10T09:00:00Z'))
    expect(Result.isSuccess(await run(0.79, clock))).toBe(true)
    expect(sent()).toEqual([])

    expect(Result.isSuccess(await run(0.02, clock))).toBe(true)
    expect(sent()).toEqual(['AI bütçesinin %80’i kullanıldı (Mart 2099)'])
    expect(send.mock.calls[0]![0]).toMatchObject({ to: OWNER })
    expect((send.mock.calls[0]![0] as { text: string }).text).toContain('Mart 2099 AI harcaması: 0,81 $ / 1,00 $ (%81).')
    expect(Object.keys(await alertsSent())).toContain('2099-03:80:1')

    expect(Result.isSuccess(await run(0.01, clock))).toBe(true)
    expect(send).toHaveBeenCalledTimes(1)

    clock.setTime(new Date('2099-04-02T09:00:00Z'))
    expect(Result.isSuccess(await run(0.81, clock))).toBe(true)
    expect(sent()).toEqual(['AI bütçesinin %80’i kullanıldı (Mart 2099)', 'AI bütçesinin %80’i kullanıldı (Nisan 2099)'])
  })

  it('100 %: no AI call, and the owner gets the 100 % e-mail once', async () => {
    const clock = createFakeDateTimeProvider(new Date('2099-05-20T09:00:00Z'))
    expect(Result.isSuccess(await run(0.95, clock))).toBe(true)
    calls = 0
    send.mockClear()
    // 0.95 spent + 0.1 reserved > 1: refused before the model.
    const r = await run(0.01, clock)
    expect(Result.isFailure(r) && r.errors[0]?.code).toBe('AI.BudgetInsufficient')
    expect(calls).toBe(0)
    expect(sent()).toEqual(['AI bütçesi doldu (Mayıs 2099)'])
    expect((send.mock.calls[0]![0] as { text: string }).text).toContain('Yeni AI işleri yeni ay başlayana kadar (1 Haziran 2099) durdu.')

    const again = await run(0.01, clock)
    expect(Result.isFailure(again)).toBe(true)
    expect(calls).toBe(0)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('without a Resend key nothing is sent or recorded, and it is logged', async () => {
    vi.stubEnv('RESEND_API_KEY', '')
    const warn = vi.spyOn(payload.logger, 'warn')
    const clock = createFakeDateTimeProvider(new Date('2099-06-10T09:00:00Z'))
    expect(Result.isSuccess(await run(0.85, clock))).toBe(true)
    expect(send).not.toHaveBeenCalled()
    expect(Object.keys(await alertsSent())).not.toContain('2099-06:80:1')
    expect(warn).toHaveBeenCalledWith(expect.anything(), expect.stringContaining('RESEND_API_KEY'))
    warn.mockRestore()
  })

  it('a failed send releases the claim, so the next call tries again', async () => {
    send.mockRejectedValueOnce(new Error('resend down'))
    const clock = createFakeDateTimeProvider(new Date('2099-07-10T09:00:00Z'))
    expect(Result.isSuccess(await run(0.85, clock))).toBe(true)
    expect(Object.keys(await alertsSent())).not.toContain('2099-07:80:1')
    expect(Result.isSuccess(await run(0.01, clock))).toBe(true)
    expect(send).toHaveBeenCalledTimes(2)
    expect(Object.keys(await alertsSent())).toContain('2099-07:80:1')
  })

  it('raising the budget mid-month re-arms the alerts for the new budget', async () => {
    const clock = createFakeDateTimeProvider(new Date('2099-09-10T09:00:00Z'))
    expect(Result.isSuccess(await run(0.85, clock))).toBe(true)
    expect(sent()).toEqual(['AI bütçesinin %80’i kullanıldı (Eylül 2099)'])
    // Budget 1 → 2: 0.85 + 0.8 = 1.65 is 82 % of the new budget.
    const r = await budgetedRun(
      payload,
      { task: 'translate', source: 'job', docRef, budgetUsd: 2, clock },
      { chain: ['m'], getModel: () => model(0.8), schema: z.object({ title: z.string() }), system: 'x'.repeat(400), maxOutputTokens: 10, prices },
    )
    expect(Result.isSuccess(r)).toBe(true)
    expect(send).toHaveBeenCalledTimes(2)
    expect(Object.keys(await alertsSent())).toEqual(expect.arrayContaining(['2099-09:80:1', '2099-09:80:2']))
  })

  it('a stale admin save of AI Ayarları cannot wipe the send record', async () => {
    const clock = createFakeDateTimeProvider(new Date('2099-08-10T09:00:00Z'))
    await run(0.85, clock)
    expect(Object.keys(await alertsSent())).toContain('2099-08:80:1')
    const admin = await payload.findByID({ collection: 'users', id: adminId })
    const req = await createLocalReq({ user: { ...admin, collection: 'users' } }, payload)
    await payload.updateGlobal({ slug: 'aiSettings', data: { alertsSent: {} }, req, overrideAccess: false })
    expect(Object.keys(await alertsSent())).toContain('2099-08:80:1')
  })
})
