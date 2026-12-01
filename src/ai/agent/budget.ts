import type { ModelMessage } from 'ai'

import type { ModelPricing } from '../catalog'
import { chainCost, estimateCost } from '../run'

/**
 * Input tokens of the 15 tool definitions (6 read, 9 card). The #304 spike measured ~3.9k on Haiku for 16 tools with the
 * system text; ours are ~6.8k characters of description + JSON schema (#309), so 4k stays an upper bound.
 */
export const TOOL_DEFS_TOKENS = 4000

/** Worst case of one agent step: every chain model answers once (a failed start may still bill), at the dearest price. */
export const stepEstimate = (chain: readonly string[], prices: ReadonlyMap<string, ModelPricing> | undefined, inputTokens: number, maxOutputTokens: number) =>
  chain.length * chainCost(chain, inputTokens, maxOutputTokens, prices)

const textChars = (m: ModelMessage) =>
  typeof m.content === 'string' ? m.content.length : m.content.reduce((n, p) => n + ('text' in p && typeof p.text === 'string' ? p.text.length : 0), 0)

/** Input of the first step: system + history at ~4 characters per token, plus the tool definitions. */
export const firstStepInputTokens = (system: string, messages: readonly ModelMessage[]) =>
  Math.ceil((system.length + messages.reduce((n, m) => n + textChars(m), 0)) / 4) + TOOL_DEFS_TOKENS

/**
 * Input of the next step: the last step's input and output (the model sees them again) plus the tool results it added.
 * When the provider reported no usage, the last estimate and the full output cap stand in.
 */
export const nextStepInputTokens = (
  last: { inputTokens: number | undefined; outputTokens: number | undefined; toolResultChars: number },
  lastEstimateInput: number,
  maxOutputTokens: number,
) => (last.inputTokens ?? lastEstimateInput) + (last.outputTokens ?? maxOutputTokens) + Math.ceil(last.toolResultChars / 4)

/** What a finished step cost: OpenRouter's reported cost, else its tokens at the catalog (or flat) price. */
export function stepCost(
  step: { modelId: string; usage: { inputTokens?: number; outputTokens?: number }; providerMetadata?: Record<string, unknown> },
  prices?: ReadonlyMap<string, ModelPricing>,
): number {
  const reported = (step.providerMetadata?.openrouter as { usage?: { cost?: number } } | undefined)?.usage?.cost
  return reported ?? estimateCost(step.modelId, step.usage.inputTokens ?? 0, step.usage.outputTokens ?? 0, prices)
}
