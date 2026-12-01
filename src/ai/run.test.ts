import { describe, expect, it } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import { APICallError } from 'ai'
import { Result } from 'tsentials/result'
import { z } from 'zod'

import { chainCost, estimateCost, estimateRun, failureUsage, runStructured } from './run'

const usage = {
  inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 20, text: 20, reasoning: 0 },
}
const reply = (text: string, cost?: number) =>
  new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: 'text', text }],
      finishReason: { unified: 'stop', raw: 'stop' },
      usage,
      warnings: [],
      ...(cost !== undefined ? { providerMetadata: { openrouter: { usage: { cost } } } } : {}),
    } as never,
  })
const truncated = (text: string) =>
  new MockLanguageModelV4({
    doGenerate: { content: [{ type: 'text', text }], finishReason: { unified: 'length', raw: 'length' }, usage, warnings: [] } as never,
  })
const failing = (status: number) =>
  new MockLanguageModelV4({
    doGenerate: async () => {
      throw new APICallError({ message: `HTTP ${status}`, url: 'x', requestBodyValues: {}, statusCode: status, isRetryable: false })
    },
  })

const schema = z.object({ title: z.string().min(1) })
const base = { schema, system: 's', prompt: 'p', maxRetries: 0, maxOutputTokens: 1234 }

describe('runStructured', () => {
  it('returns the first model that produces schema-valid output, with model id and cost', async () => {
    const models: Record<string, MockLanguageModelV4> = { a: reply('{"nope":1}'), b: reply('{"title":"Iroko deck"}', 0.004) }
    const r = await runStructured({ ...base, chain: ['a', 'b'], getModel: (id) => models[id]! })
    expect(Result.isSuccess(r)).toBe(true)
    if (Result.isSuccess(r)) {
      expect(r.value.output).toEqual({ title: 'Iroko deck' })
      expect(r.value.model).toBe('b')
      // a's failed (schema-invalid) attempt is paid too: 100 in × $3/M + 20 out × $15/M = 0.0006 (estimate), + b's 0.004.
      expect(r.value.costUsd).toBeCloseTo(0.0046, 10)
      expect(r.value.attempts.map((a) => a.model)).toEqual(['a', 'b'])
    }
  })

  it('falls through provider errors (e.g. 500) to the next model', async () => {
    const models: Record<string, MockLanguageModelV4> = { a: failing(500), b: reply('{"title":"ok"}') }
    const r = await runStructured({ ...base, chain: ['a', 'b'], getModel: (id) => models[id]! })
    expect(Result.isSuccess(r) && r.value.model).toBe('b')
  })

  it('stops the chain on 402 (no credit) instead of burning the next model', async () => {
    const b = reply('{"title":"ok"}')
    const models: Record<string, MockLanguageModelV4> = { a: failing(402), b }
    const r = await runStructured({ ...base, chain: ['a', 'b'], getModel: (id) => models[id]! })
    expect(Result.isFailure(r) && r.errors[0]?.code).toBe('AI.PaymentRequired')
    expect(b.doGenerateCalls).toHaveLength(0)
  })

  it('fails with AI.AllModelsFailed when every model fails', async () => {
    const models: Record<string, MockLanguageModelV4> = { a: reply('x'), b: failing(500) }
    const r = await runStructured({ ...base, chain: ['a', 'b'], getModel: (id) => models[id]! })
    expect(Result.isFailure(r) && r.errors[0]?.code).toBe('AI.AllModelsFailed')
  })

  it('fails fast on an empty chain', async () => {
    const r = await runStructured({ ...base, chain: [], getModel: () => reply('{}') })
    expect(Result.isFailure(r) && r.errors[0]?.code).toBe('AI.NoModels')
  })

  it('estimates the cost from tokens when the provider reports none (budget always counts)', async () => {
    const r = await runStructured({ ...base, chain: ['a'], getModel: () => reply('{"title":"ok"}') })
    expect(Result.isSuccess(r) && r.value.costUsd).toBeCloseTo(0.0006, 10) // 100 × 3e-6 + 20 × 15e-6
  })

  it('a failed run still reports what it cost: every attempt, schema failures and provider errors included', async () => {
    const models: Record<string, MockLanguageModelV4> = { a: reply('x'), b: failing(500) }
    const r = await runStructured({ ...base, system: 's'.repeat(400), prompt: 'p'.repeat(400), chain: ['a', 'b'], getModel: (id) => models[id]! })
    expect(Result.isFailure(r)).toBe(true)
    // a: usage 100/20 → 0.0006; b (no usage): input estimated from 800 chars / 4 = 200 tokens × 3e-6 = 0.0006.
    expect(Result.isFailure(r) && failureUsage(r.errors).costUsd).toBeCloseTo(0.0012, 10)
  })

  it('a 402 stop reports the estimated input cost of that attempt', async () => {
    const r = await runStructured({ ...base, prompt: 'p'.repeat(399), chain: ['a'], getModel: () => failing(402) })
    expect(Result.isFailure(r) && failureUsage(r.errors).costUsd).toBeCloseTo(100 * 3e-6, 10) // ceil(400/4) tokens
  })
})

describe('runStructured repair pass (#270)', () => {
  it("repairs the first model's broken JSON and never calls the second model", async () => {
    const b = reply('{"title":"b"}')
    const models: Record<string, MockLanguageModelV4> = { a: reply('```json\n{"title":"Iroko deck",'), b }
    const r = await runStructured({ ...base, chain: ['a', 'b'], getModel: (id) => models[id]! })
    expect(Result.isSuccess(r)).toBe(true)
    if (Result.isSuccess(r)) {
      expect(r.value.output).toEqual({ title: 'Iroko deck' })
      expect(r.value.model).toBe('a')
      // The broken answer is billed like any other: 100 in × $3/M + 20 out × $15/M = 0.0006.
      expect(r.value.attempts).toEqual([{ model: 'a', ok: true, repaired: true, costUsd: expect.closeTo(0.0006, 10) }])
      expect(r.value.inputTokens).toBe(100)
      expect(r.value.outputTokens).toBe(20)
    }
    expect(b.doGenerateCalls).toHaveLength(0)
  })

  it('an unrepairable answer still moves on to the next model', async () => {
    const models: Record<string, MockLanguageModelV4> = { a: reply('{"title" "x"}'), b: reply('{"title":"ok"}') }
    const r = await runStructured({ ...base, chain: ['a', 'b'], getModel: (id) => models[id]! })
    expect(Result.isSuccess(r) && r.value.model).toBe('b')
    expect(Result.isSuccess(r) && r.value.attempts.map((a) => [a.model, a.ok, a.repaired])).toEqual([
      ['a', false, undefined],
      ['b', true, undefined],
    ])
  })

  it('never repairs an answer cut off by the token limit: the next model is asked', async () => {
    // Structurally repairable (only the closing brace is missing), but finishReason "length" means content may be missing too.
    const models: Record<string, MockLanguageModelV4> = { a: truncated('{"title":"Iroko deck"'), b: reply('{"title":"ok"}') }
    const r = await runStructured({ ...base, chain: ['a', 'b'], getModel: (id) => models[id]! })
    expect(Result.isSuccess(r) && r.value.model).toBe('b')
    expect(Result.isSuccess(r) && r.value.attempts.map((a) => [a.model, a.ok, a.repaired])).toEqual([
      ['a', false, undefined],
      ['b', true, undefined],
    ])
  })
})

// Per-token prices from the catalog (docs/kolay-panel/spikes/ai-infra.md: Haiku 0.10/0.50 $/M, Sonnet 2/10 $/M).
const prices = new Map([
  ['anthropic/claude-haiku-5.5', { prompt: 1e-7, completion: 5e-7 }],
  ['anthropic/claude-sonnet-5.5', { prompt: 2e-6, completion: 1e-5 }],
])

describe('estimateCost / chainCost (catalog price, else the flat 3/15 $/M)', () => {
  it('prices a model from the catalog', () => {
    expect(estimateCost('anthropic/claude-haiku-5.5', 1000, 200, prices)).toBeCloseTo(0.0002, 12) // 1000×1e-7 + 200×5e-7
    expect(estimateCost('anthropic/claude-sonnet-5.5', 1000, 200, prices)).toBeCloseTo(0.004, 12) // 1000×2e-6 + 200×1e-5
  })
  it('falls back to the flat price when the model or the catalog is missing', () => {
    expect(estimateCost('x/unknown', 1000, 200, prices)).toBeCloseTo(0.006, 12) // 1000×3e-6 + 200×15e-6
    expect(estimateCost('anthropic/claude-haiku-5.5', 1000, 200)).toBeCloseTo(0.006, 12)
  })
  it('a chain is priced at its most expensive model', () => {
    expect(chainCost(['anthropic/claude-haiku-5.5', 'anthropic/claude-sonnet-5.5'], 1000, 200, prices)).toBeCloseTo(0.004, 12)
    expect(chainCost(['anthropic/claude-haiku-5.5', 'x/unknown'], 1000, 200, prices)).toBeCloseTo(0.006, 12)
  })
})

describe('estimateRun (the budget reservation of a run)', () => {
  it('every model of the chain answers once at the most expensive price, the full output cap each time', () => {
    // 800 chars / 4 = 200 input tokens; sonnet is dearest: 200×2e-6 + 1000×1e-5 = 0.0104; × 2 attempts = 0.0208.
    const chain = ['anthropic/claude-haiku-5.5', 'anthropic/claude-sonnet-5.5']
    expect(estimateRun({ chain, system: 'x'.repeat(500), prompt: 'y'.repeat(300), maxOutputTokens: 1000, prices })).toBeCloseTo(0.0208, 12)
  })
  it('an image adds its tokens and its catalog price', () => {
    const p = new Map([['v', { prompt: 1e-6, completion: 0, image: 0.002 }]])
    const messages = [{ role: 'user' as const, content: [{ type: 'file' as const, data: new Uint8Array(1), mediaType: 'image/webp' }] }]
    // 1000 image tokens × 1e-6 = 0.001, + 0.002 per image; no text, no output price.
    expect(estimateRun({ chain: ['v'], system: '', messages, maxOutputTokens: 10, prices: p })).toBeCloseTo(0.003, 12)
  })
})

describe('runStructured pricing and output cap', () => {
  it('estimates each attempt at its own model price; the provider-reported cost still wins', async () => {
    const models: Record<string, MockLanguageModelV4> = { 'anthropic/claude-haiku-5.5': reply('x'), 'anthropic/claude-sonnet-5.5': reply('{"title":"ok"}') }
    const r = await runStructured({ ...base, prices, chain: Object.keys(models), getModel: (id) => models[id]! })
    // haiku (schema fail, usage 100/20): 100×1e-7 + 20×5e-7 = 0.00002; sonnet: 100×2e-6 + 20×1e-5 = 0.0004.
    expect(Result.isSuccess(r) && r.value.attempts.map((a) => a.costUsd)).toEqual([expect.closeTo(0.00002, 12), expect.closeTo(0.0004, 12)])
    const reported = await runStructured({ ...base, prices, chain: ['anthropic/claude-haiku-5.5'], getModel: () => reply('{"title":"ok"}', 0.01) })
    expect(Result.isSuccess(reported) && reported.value.costUsd).toBe(0.01)
  })

  it('sends the output token cap to the provider', async () => {
    const m = reply('{"title":"ok"}')
    await runStructured({ ...base, chain: ['a'], getModel: () => m })
    expect(m.doGenerateCalls[0]?.maxOutputTokens).toBe(1234)
  })
})

describe('failed vision call estimate', () => {
  it('adds the per-image price on top of the image tokens', async () => {
    const img = new Map([['g/vision', { prompt: 1e-6, completion: 4e-6, image: 0.002 }]])
    const r = await runStructured({
      ...base,
      prices: img,
      system: 's'.repeat(399),
      prompt: undefined,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'k' }, { type: 'file', data: new Uint8Array([1]), mediaType: 'image/png' }] }],
      chain: ['g/vision'],
      getModel: () => failing(500),
    })
    // text: ceil(400/4) = 100 tokens; image: 1000 tokens; (100 + 1000) × 1e-6 = 0.0011, + 1 image × 0.002 = 0.0031.
    expect(Result.isFailure(r) && failureUsage(r.errors).costUsd).toBeCloseTo(0.0031, 12)
  })
})
