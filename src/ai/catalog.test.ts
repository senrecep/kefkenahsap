import { describe, expect, it } from 'vitest'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'
import { createFakeDateTimeProvider } from 'tsentials/time'

import { createModelCatalog, modelsFor, priceMap, pricesWithin } from './catalog'

const HOUR = 60 * 60 * 1000
const body = { data: [{ id: 'google/gemini-3.8-flash', name: 'Gemini 3.8 Flash' }, { id: 'anthropic/claude-haiku-5.5' }] }

function setup(responses: Result<unknown>[]) {
  const clock = createFakeDateTimeProvider(new Date('2026-10-14T10:00:00Z'))
  let calls = 0
  const catalog = createModelCatalog({
    fetchList: async () => responses[Math.min(calls++, responses.length - 1)]!,
    clock,
  })
  return { clock, catalog, calls: () => calls }
}

describe('OpenRouter model catalog', () => {
  it('returns id + name (name falls back to the id), sorted by id', async () => {
    const { catalog } = setup([Result.success(body)])
    const r = await catalog.list()
    expect(Result.isSuccess(r) && r.value).toEqual([
      { id: 'anthropic/claude-haiku-5.5', name: 'anthropic/claude-haiku-5.5' },
      { id: 'google/gemini-3.8-flash', name: 'Gemini 3.8 Flash' },
    ])
  })

  it('serves the cached list for an hour, then fetches again', async () => {
    const { catalog, clock, calls } = setup([Result.success(body)])
    await catalog.list()
    clock.advance(HOUR - 1)
    await catalog.list()
    expect(calls()).toBe(1)
    clock.advance(2)
    await catalog.list()
    expect(calls()).toBe(2)
  })

  it('keeps a failure for 60 s (no retry storm), then tries again', async () => {
    const { catalog, clock, calls } = setup([Result.failure(Err.unexpected('Http.500', 'boom')), Result.success(body)])
    const first = await catalog.list()
    expect(Result.isFailure(first) && first.errors[0]?.code).toBe('Http.500')
    clock.advance(59_999)
    expect(Result.isFailure(await catalog.list())).toBe(true)
    expect(calls()).toBe(1)
    clock.advance(2)
    expect(Result.isSuccess(await catalog.list())).toBe(true)
    expect(calls()).toBe(2)
  })

  it('concurrent callers share one in-flight fetch', async () => {
    const { catalog, calls } = setup([Result.success(body)])
    const [a, b, c] = await Promise.all([catalog.list(), catalog.list(), catalog.list()])
    expect(calls()).toBe(1)
    expect(Result.isSuccess(a) && Result.isSuccess(b) && Result.isSuccess(c)).toBe(true)
  })

  it('rejects a response that is not a model list (fallback to free text)', async () => {
    const { catalog } = setup([Result.success({ error: 'nope' })])
    const r = await catalog.list()
    expect(Result.isFailure(r) && r.errors[0]?.code).toBe('AI.ModelListInvalid')
  })
  it('accepts an empty model list', async () => {
    expect(Result.isFailure(await setup([Result.success({ data: [] })]).catalog.list())).toBe(false)
  })
})

// OpenRouter /models sends per-token prices as strings ("-1" on router models whose price depends on the pick).
const priced = {
  data: [
    {
      id: 'anthropic/claude-haiku-5.5',
      name: 'Claude Haiku 5.5',
      pricing: { prompt: '0.0000001', completion: '0.0000005', image: '0' },
      architecture: { input_modalities: ['text', 'image'] },
      supported_parameters: ['tools', 'max_tokens'],
      context_length: 200000,
    },
    { id: 'openrouter/auto', pricing: { prompt: '-1', completion: '-1' }, architecture: { input_modalities: ['text'] } },
    { id: 'x/blank', pricing: { prompt: '', completion: '' }, architecture: 'garbage' },
    { id: 'x/free', pricing: { prompt: '0', completion: '0' } },
    { id: 'x/nameless', name: null },
    'not-a-model',
    { id: '' },
  ],
}

describe('catalog pricing and capabilities', () => {
  it('parses string prices, modalities, parameters and context length', async () => {
    const { catalog } = setup([Result.success(priced)])
    const r = await catalog.list()
    expect(Result.isSuccess(r)).toBe(true)
    if (!Result.isSuccess(r)) return
    expect(r.value.find((m) => m.id === 'anthropic/claude-haiku-5.5')).toEqual({
      id: 'anthropic/claude-haiku-5.5',
      name: 'Claude Haiku 5.5',
      pricing: { prompt: 1e-7, completion: 5e-7, image: 0 },
      inputModalities: ['text', 'image'],
      supportedParameters: ['tools', 'max_tokens'],
      contextLength: 200000,
    })
  })

  it('"-1" and "" are no price (fall back), "0" is a real free price; an odd field never drops the list', async () => {
    const { catalog } = setup([Result.success(priced)])
    const r = await catalog.list()
    expect(Result.isSuccess(r)).toBe(true)
    if (!Result.isSuccess(r)) return
    // A null name falls back to the id; entries that are not models are dropped one by one, the rest stays.
    expect(r.value.map((m) => m.id)).toEqual(['anthropic/claude-haiku-5.5', 'openrouter/auto', 'x/blank', 'x/free', 'x/nameless'])
    expect(r.value.find((m) => m.id === 'x/nameless')?.name).toBe('x/nameless')
    const prices = priceMap(r.value)
    expect(prices.has('openrouter/auto')).toBe(false)
    expect(prices.has('x/blank')).toBe(false)
    expect(prices.get('x/free')).toEqual({ prompt: 0, completion: 0 })
    expect(r.value.find((m) => m.id === 'x/blank')?.inputModalities).toBeUndefined()
  })

  it('picker: vision tasks offer only image-input models (unknown modality kept), other tasks offer all', async () => {
    const { catalog } = setup([Result.success(priced)])
    const r = await catalog.list()
    if (!Result.isSuccess(r)) throw new Error('list failed')
    expect(modelsFor('tagImage', r.value)).toEqual(['anthropic/claude-haiku-5.5', 'x/blank', 'x/free', 'x/nameless'])
    expect(modelsFor('translate', r.value)).toEqual(['anthropic/claude-haiku-5.5', 'openrouter/auto', 'x/blank', 'x/free', 'x/nameless'])
  })
})

describe('pricesWithin (a slow catalog never holds up a model call)', () => {
  it('returns the prices when the list answers in time', async () => {
    const { catalog } = setup([Result.success(priced)])
    expect((await pricesWithin(catalog, 1000)).get('x/free')).toEqual({ prompt: 0, completion: 0 })
  })
  it('returns no prices (flat rate) when the list is slow or failed', async () => {
    const slow = { list: () => new Promise<never>(() => {}) }
    expect((await pricesWithin(slow, 5)).size).toBe(0)
    const { catalog } = setup([Result.failure(Err.unexpected('Http.500', 'boom'))])
    expect((await pricesWithin(catalog, 1000)).size).toBe(0)
  })
})
