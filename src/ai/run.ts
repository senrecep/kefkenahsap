import { APICallError, generateText, NoObjectGeneratedError, Output, type LanguageModel, type ModelMessage } from 'ai'
import { Err, ErrorMetadata, type AppError } from 'tsentials/errors'
import { Result } from 'tsentials/result'
import type { z } from 'zod'

import type { ModelPricing } from './catalog'
import { repairJson } from './repair'

/** `repaired`: the answer failed the schema as sent and passed after the JSON repair pass (#270). */
export type Attempt = { model: string; ok: boolean; repaired?: true; error?: string; costUsd: number }
export type StructuredRun<T> = {
  output: T
  model: string
  /** Cost of the whole run: every attempt, failed ones included (provider-reported, else estimated). */
  costUsd: number
  inputTokens?: number
  outputTokens?: number
  attempts: Attempt[]
}

type Args<S extends z.ZodType> = {
  /** Ordered model ids; the first schema-valid answer wins (geolyt pattern). */
  chain: string[]
  getModel: (id: string) => LanguageModel | Promise<LanguageModel>
  schema: S
  system: string
  prompt?: string
  messages?: ModelMessage[]
  temperature?: number
  maxRetries?: number
  /** Output cap for the task (MAX_OUTPUT_TOKENS); bounds both the answer and the cost estimate. */
  maxOutputTokens: number
  /** Per-model catalog prices (modelPrices()); missing models are estimated at the flat rate. */
  prices?: ReadonlyMap<string, ModelPricing>
}

/** Fallback when the catalog has no price for a model: a Sonnet-class list price, on the safe (high) side. */
const FLAT: ModelPricing = { prompt: 3 / 1e6, completion: 15 / 1e6 }
const IMAGE_TOKENS = 1000

/** Cost of a call from tokens: the model's catalog price, else the flat rate. The provider-reported cost beats both. */
export function estimateCost(modelId: string, inputTokens: number, outputTokens: number, prices?: ReadonlyMap<string, ModelPricing>): number {
  const p = prices?.get(modelId) ?? FLAT
  return inputTokens * p.prompt + outputTokens * p.completion
}

/** Worst case for one attempt anywhere in the chain: the most expensive model's price. */
export const chainCost = (chain: readonly string[], inputTokens: number, outputTokens: number, prices?: ReadonlyMap<string, ModelPricing>) =>
  Math.max(0, ...chain.map((id) => estimateCost(id, inputTokens, outputTokens, prices)))

/**
 * Budget reservation for a run (#268): every model of the chain answers once, each at the chain's highest price and the
 * full output cap, images at their tokens plus their catalog price. A run can never cost more than this.
 */
export function estimateRun(args: Pick<Args<z.ZodType>, 'chain' | 'system' | 'prompt' | 'messages' | 'maxOutputTokens' | 'prices'>): number {
  const input = estimateInput(args)
  const one = (id: string) => estimateCost(id, input.tokens, args.maxOutputTokens, args.prices) + input.files * (args.prices?.get(id)?.image ?? 0)
  return args.chain.length * Math.max(0, ...args.chain.map(one))
}

/** Input size when the provider returned no usage (failed call): ~4 characters per token, a flat amount per file. */
function estimateInput(args: { system: string; prompt?: string; messages?: ModelMessage[] }): { tokens: number; files: number } {
  let chars = args.system.length + (args.prompt?.length ?? 0)
  let files = 0
  for (const m of args.messages ?? []) {
    if (typeof m.content === 'string') chars += m.content.length
    else
      for (const part of m.content) {
        if (part.type === 'text') chars += part.text.length
        else files++
      }
  }
  return { tokens: Math.ceil(chars / 4) + files * IMAGE_TOKENS, files }
}

/** Cost of a failed run, carried in the error metadata (budget rows are written on failure too). */
export function failureUsage(errors: readonly AppError[]): { costUsd: number } {
  const v = errors[0]?.metadata?.get('costUsd')
  return { costUsd: typeof v === 'number' ? v : 0 }
}

const total = (attempts: Attempt[]) => attempts.reduce((s, a) => s + a.costUsd, 0)
const failed = (code: string, description: string, attempts: Attempt[], type: 'unexpected' | 'validation' = 'unexpected') =>
  Result.failure(Err[type](code, description, ErrorMetadata.fromRecord({ costUsd: total(attempts) })))

/**
 * Structured generation across a model fallback chain.
 * Schema failures and provider errors move on to the next model; 402 (no credit) stops the chain.
 * Every attempt is costed: the provider's reported cost, else an estimate from tokens.
 */
export async function runStructured<S extends z.ZodType>(args: Args<S>): Promise<Result<StructuredRun<z.infer<S>>>> {
  if (!args.chain.length) return failed('AI.NoModels', 'No model configured for this task', [], 'validation')
  const attempts: Attempt[] = []
  for (const id of args.chain) {
    try {
      const res = await generateText({
        model: await args.getModel(id),
        system: args.system,
        ...(args.messages ? { messages: args.messages } : { prompt: args.prompt ?? '' }),
        output: Output.object({ schema: args.schema }),
        temperature: args.temperature ?? 0.2,
        maxRetries: args.maxRetries ?? 1,
        maxOutputTokens: args.maxOutputTokens,
      })
      const reported = (res.providerMetadata?.openrouter as { usage?: { cost?: number } } | undefined)?.usage?.cost
      attempts.push({ model: id, ok: true, costUsd: reported ?? estimateCost(id, res.usage.inputTokens ?? 0, res.usage.outputTokens ?? 0, args.prices) })
      return Result.success({
        output: res.output as z.infer<S>,
        model: id,
        costUsd: total(attempts),
        inputTokens: res.usage.inputTokens,
        outputTokens: res.usage.outputTokens,
        attempts,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message.slice(0, 300) : String(err)
      // A schema-invalid answer was generated and billed: its usage is on the error. Otherwise estimate the input.
      const usage = NoObjectGeneratedError.isInstance(err) ? err.usage : undefined
      const input = estimateInput(args)
      // Images: their tokens plus any per-image price the catalog lists (an overcount at worst, never an undercount).
      const costUsd = usage
        ? estimateCost(id, usage.inputTokens ?? 0, usage.outputTokens ?? 0, args.prices)
        : estimateCost(id, input.tokens, 0, args.prices) + input.files * (args.prices?.get(id)?.image ?? 0)
      // Repair pass: an almost-valid answer is already paid for; fixing it beats paying the next model for the same work.
      // Never for finishReason "length": a token-limit cut means content may be missing, so the next model is asked.
      const repaired =
        NoObjectGeneratedError.isInstance(err) && err.text && err.finishReason !== 'length' ? repairJson(err.text, args.schema) : undefined
      if (repaired && Result.isSuccess(repaired)) {
        attempts.push({ model: id, ok: true, repaired: true, costUsd })
        return Result.success({ output: repaired.value, model: id, costUsd: total(attempts), inputTokens: usage?.inputTokens, outputTokens: usage?.outputTokens, attempts })
      }
      attempts.push({ model: id, ok: false, error: message, costUsd })
      if (APICallError.isInstance(err) && err.statusCode === 402) return failed('AI.PaymentRequired', 'OpenRouter credit exhausted (402)', attempts)
    }
  }
  return failed('AI.AllModelsFailed', `All models failed: ${attempts.map((a) => `${a.model}: ${a.error}`).join(' | ')}`, attempts)
}
