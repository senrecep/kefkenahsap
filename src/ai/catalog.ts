import { Err } from 'tsentials/errors'
import { fetchResult } from 'tsentials/http'
import { Result } from 'tsentials/result'
import { SystemDateTimeProvider, type DateTimeProvider } from 'tsentials/time'
import { z } from 'zod'

import { isFakeAi } from './models'

/** USD per token (image: per image), as OpenRouter lists them. */
export type ModelPricing = { prompt: number; completion: number; image?: number }
export type ModelInfo = {
  id: string
  name: string
  pricing?: ModelPricing
  inputModalities?: string[]
  supportedParameters?: string[]
  contextLength?: number
}

// Capability fields are best effort: an odd value drops that field, never the whole list (the picker would go to free text).
const ItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().nullish().catch(undefined),
  pricing: z.object({ prompt: z.unknown(), completion: z.unknown(), image: z.unknown() }).partial().optional().catch(undefined),
  architecture: z.object({ input_modalities: z.array(z.string()).optional().catch(undefined) }).optional().catch(undefined),
  supported_parameters: z.array(z.string()).optional().catch(undefined),
  context_length: z.number().optional().catch(undefined),
})
type ListItem = z.infer<typeof ItemSchema>
// Entries that are not models are dropped one by one; only a body that is not a list fails.
const ListSchema = z.object({ data: z.array(z.unknown()) })
const toItems = (data: unknown[]) => data.flatMap((x) => {
  const m = ItemSchema.safeParse(x)
  return m.success ? [toInfo(m.data)] : []
})

/** Prices come as strings; "-1" (router models) and "" are no price, so the caller falls back to the flat rate. */
const price = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isFinite(n) && n >= 0 ? n : undefined
}

function toInfo(m: ListItem): ModelInfo {
  const [prompt, completion, image] = [price(m.pricing?.prompt), price(m.pricing?.completion), price(m.pricing?.image)]
  return {
    id: m.id,
    name: m.name || m.id,
    pricing: prompt !== undefined && completion !== undefined ? { prompt, completion, ...(image !== undefined && { image }) } : undefined,
    inputModalities: m.architecture?.input_modalities,
    supportedParameters: m.supported_parameters,
    contextLength: m.context_length,
  }
}

export const priceMap = (models: readonly ModelInfo[]): ReadonlyMap<string, ModelPricing> =>
  new Map(models.flatMap((m): [string, ModelPricing][] => (m.pricing ? [[m.id, m.pricing]] : [])))

/** Tasks that send an image need a model that reads images. A model with no modality data stays (the list is a hint). */
const NEEDS_IMAGE = new Set(['tagImage'])
export const modelsFor = (task: string, models: readonly ModelInfo[]): string[] =>
  models.filter((m) => !NEEDS_IMAGE.has(task) || !m.inputModalities || m.inputModalities.includes('image')).map((m) => m.id)
const TTL_MS = 60 * 60 * 1000
const FAIL_TTL_MS = 60 * 1000

/**
 * OpenRouter model list for the admin picker, cached for an hour. A failure is kept for 60 s (then retried); the picker
 * takes free text meanwhile. Concurrent callers share one in-flight fetch.
 */
export function createModelCatalog({ fetchList, clock }: { fetchList: () => Promise<Result<unknown>>; clock: DateTimeProvider }) {
  let cache: { at: number; ttl: number; result: Result<ModelInfo[]> } | undefined
  let inFlight: Promise<Result<ModelInfo[]>> | undefined

  async function load(): Promise<Result<ModelInfo[]>> {
    const res = await fetchList()
    let result: Result<ModelInfo[]>
    if (!res.ok) result = res
    else {
      const parsed = ListSchema.safeParse(res.value)
      result = parsed.success
        ? Result.success(toItems(parsed.data.data).sort((a, b) => a.id.localeCompare(b.id)))
        : Result.failure(Err.unexpected('AI.ModelListInvalid', 'OpenRouter model listesi okunamadı'))
    }
    cache = { at: clock.utcNowMs(), ttl: result.ok ? TTL_MS : FAIL_TTL_MS, result }
    return result
  }

  return {
    list(): Promise<Result<ModelInfo[]>> {
      if (cache && clock.utcNowMs() - cache.at < cache.ttl) return Promise.resolve(cache.result)
      inFlight ??= load().finally(() => (inFlight = undefined))
      return inFlight
    },
  }
}

// AI_FAKE_PROVIDER: local dev and tests never reach OpenRouter, not even the free /models list.
const FAKE_LIST = { data: [{ id: 'fake/model-a', name: 'Fake model A' }, { id: 'fake/model-b', name: 'Fake model B' }] }

export const modelCatalog = createModelCatalog({
  fetchList: () =>
    isFakeAi()
      ? Promise.resolve(Result.success(FAKE_LIST))
      : fetchResult.get<unknown>('https://openrouter.ai/api/v1/models', { timeout: 5000 }),
  clock: SystemDateTimeProvider,
})

/**
 * Per-model prices for cost estimates. A failed list, or one that has not answered within `ms`, gives no prices and the
 * estimates use the flat (high) rate: a cold or slow catalog never holds up a model call. The fetch still fills the cache.
 */
export async function pricesWithin(catalog: { list(): Promise<Result<ModelInfo[]>> }, ms: number): Promise<ReadonlyMap<string, ModelPricing>> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms)
  })
  const list = await Promise.race([catalog.list(), late]).finally(() => clearTimeout(timer))
  return list?.ok ? priceMap(list.value) : new Map()
}

export const modelPrices = () => pricesWithin(modelCatalog, 1500)
