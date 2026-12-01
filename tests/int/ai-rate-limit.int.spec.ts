// #269: the AI rate limit is a count of the user's own ai_usage rows of the last 10 minutes (jobs left out), checked
// inside the reservation's transaction. One counter for every AI endpoint; it lives in the DB, not in process memory.
import { sql } from '@payloadcms/db-postgres'
import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { MockLanguageModelV4 } from 'ai/test'
import { createLocalReq, getPayload, type Payload } from 'payload'
import { Result } from 'tsentials/result'
import { createFakeDateTimeProvider, SystemDateTimeProvider } from 'tsentials/time'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { aiGate } from '@/ai/guard'
import { budgetedRun, reserveBudget, type AiSource } from '@/ai/reserve'
import { aiDraftEndpoint, aiTagMediaEndpoint, aiTranslateEndpoint } from '@/endpoints/ai'

const stamp = Date.now()
const docRef = `rate-test:${stamp}`
const MIN = 60_000
let payload: Payload
const users: number[] = []

async function newEditor(tag: string) {
  const u = await payload.create({ collection: 'users', data: { email: `ai-rate-${tag}-${stamp}@test.local`, password: 'x-strong-pass', name: 'Editör', role: 'editor' } })
  users.push(u.id)
  return u
}
const reserve = (userId: number, clock: ReturnType<typeof createFakeDateTimeProvider>, task = 'translate', source: AiSource = 'button') =>
  reserveBudget(payload, { task, source, userId, docRef, estimateUsd: 0.001, budgetUsd: null, clock })

/** An endpoint request as the admin buttons send it: JSON body, signed-in user. */
async function post(endpoint: { handler: (req: never) => Promise<Response> | Response }, user: object, body: object) {
  const req = Object.assign(await createLocalReq({ user: { ...user, collection: 'users' } as never }, payload), {
    method: 'POST',
    headers: new Headers({ 'content-type': 'application/json' }),
    text: async () => JSON.stringify(body),
  })
  return endpoint.handler(req as never)
}

let calls = 0
const model = new MockLanguageModelV4({
  doGenerate: async () => {
    calls++
    return {
      content: [{ type: 'text', text: '{"title":"ok"}' }],
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } },
      warnings: [],
      providerMetadata: { openrouter: { usage: { cost: 0.001 } } },
    }
  },
})
const args = { chain: ['m'], getModel: () => model, schema: z.object({ title: z.string() }), system: 'x', maxOutputTokens: 10, prices: new Map([['m', { prompt: 1e-6, completion: 1e-6 }]]) }

beforeAll(async () => {
  const { default: config } = await import('@/payload.config')
  payload = await getPayload({ config: await config })
  await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 1000 } })
})
afterAll(async () => {
  await payload.delete({ collection: 'ai-usage', where: { docRef: { equals: docRef } } })
  for (const id of users) await payload.delete({ collection: 'users', id }).catch(() => {})
  await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 10 } })
})

describe('AI rate limit in the DB (#269)', () => {
  it('10 requests in 10 minutes across tasks: the 11th is refused on every endpoint, and opens again 10 minutes later', async () => {
    const editor = await newEditor('a')
    const t0 = SystemDateTimeProvider.utcNowMs()
    const clock = createFakeDateTimeProvider(new Date(t0))
    // The work behind three different endpoints: document translate, draft, photo translate.
    for (const task of ['translate', 'draftGuide', 'translate', 'draftProjectStory', 'translate', 'draftGuide', 'translate', 'draftGuide', 'translate', 'draftGuide'])
      expect(Result.isSuccess(await reserve(editor.id, clock, task))).toBe(true)

    clock.setTime(new Date(t0 + 4 * MIN))
    const eleventh = await reserve(editor.id, clock, 'draftGuide')
    expect(Result.isFailure(eleventh) && eleventh.errors[0]?.code).toBe('AI.RateLimited')
    // The oldest of the ten leaves the window at t0+10min: 6 minutes from now.
    expect(Result.isFailure(eleventh) && eleventh.errors[0]?.metadata?.get('retryAfterSec')).toBe(6 * 60)

    // The binding check sits in front of the model: no call, no new row.
    const before = calls
    const viaRun = await budgetedRun(payload, { task: 'translate', source: 'button', userId: editor.id, docRef, budgetUsd: null, clock }, args)
    expect(Result.isFailure(viaRun) && viaRun.errors[0]?.code).toBe('AI.RateLimited')
    expect(calls).toBe(before)

    // Every endpoint reads the same counter (the rows above were written at the real time t0).
    for (const [endpoint, body] of [[aiTranslateEndpoint, { collection: 'guides', id: 1 }], [aiDraftEndpoint, { collection: 'guides', id: 1, notes: 'a' }], [aiTagMediaEndpoint, { id: 1 }]] as const) {
      const res = await post(endpoint, editor, body)
      expect(res.status).toBe(429)
      const json = await res.json()
      expect(json.code).toBe('AI.RateLimited')
      // Rows at real t0, so the oldest leaves the window ~600 s from now; the endpoint must substitute that.
      expect(json.error).toBe('AI istek sınırına ulaştınız (10 dakikada 10 istek). 10 dakika sonra tekrar deneyin.')
      const retryAfter = Number(res.headers.get('retry-after'))
      expect(retryAfter).toBeGreaterThanOrEqual(590)
      expect(retryAfter).toBeLessThanOrEqual(600)
    }

    clock.setTime(new Date(t0 + 10 * MIN + 1_000))
    expect(Result.isSuccess(await reserve(editor.id, clock, 'draftGuide'))).toBe(true)
  })

  it('15 presses at once: exactly 10 get through (count and insert share the reservation lock)', async () => {
    const editor = await newEditor('p')
    const clock = createFakeDateTimeProvider(new Date())
    const results = await Promise.all(Array.from({ length: 15 }, () => reserve(editor.id, clock)))
    expect(results.filter(Result.isSuccess)).toHaveLength(10)
    expect(results.filter(Result.isFailure).map((r) => r.errors[0]?.code)).toEqual(Array(5).fill('AI.RateLimited'))
  })

  it('20 job rows (photo uploads) of the same user are not counted; a wizard request then goes through', async () => {
    const editor = await newEditor('b')
    const clock = createFakeDateTimeProvider(new Date())
    for (let i = 0; i < 20; i++) expect(Result.isSuccess(await reserve(editor.id, clock, 'tagImage', 'job'))).toBe(true)
    expect(Result.isSuccess(await reserve(editor.id, clock, 'draftGuide', 'wizard'))).toBe(true)
    const req = await createLocalReq({ user: { ...editor, collection: 'users' } as never }, payload)
    expect(Result.isSuccess(await aiGate(payload, req))).toBe(true)
  })

  it('a new payload instance does not reset the counter: rows left by an earlier process still count', async () => {
    const editor = await newEditor('c')
    const now = new Date().toISOString()
    const drizzle = (payload.db as unknown as PostgresAdapter).drizzle
    // Written straight into the table, as another process (or the one before a restart) would have left them.
    for (let i = 0; i < 10; i++)
      await drizzle.execute(sql`INSERT INTO "ai_usage" ("task", "cost_usd", "state", "source", "user_id", "doc_ref", "created_at", "updated_at")
        VALUES ('translate', 0.001, 'settled', 'button', ${editor.id}, ${docRef}, ${now}, ${now})`)
    const req = await createLocalReq({ user: { ...editor, collection: 'users' } as never }, payload)
    const gate = await aiGate(payload, req)
    expect(Result.isFailure(gate) && gate.errors[0]?.code).toBe('AI.RateLimited')
    const r = await reserve(editor.id, createFakeDateTimeProvider(new Date()))
    expect(Result.isFailure(r) && r.errors[0]?.code).toBe('AI.RateLimited')
    // Another editor is not affected.
    const other = await newEditor('d')
    expect(Result.isSuccess(await aiGate(payload, await createLocalReq({ user: { ...other, collection: 'users' } as never }, payload)))).toBe(true)
  })
})
