import { createOpenRouter } from '@openrouter/ai-sdk-provider'
import type { LanguageModel } from 'ai'


export type AiTask = 'tagImage' | 'translate' | 'draftGuide' | 'draftProjectStory' | 'wizardGuide' | 'draftProject' | 'draftCategory' | 'suggestTagAxis' | 'agent'
export const AI_TASKS: AiTask[] = ['tagImage', 'translate', 'draftGuide', 'draftProjectStory', 'wizardGuide', 'draftProject', 'draftCategory', 'suggestTagAxis', 'agent']

/** Defaults verified in the F0 spike (docs/SPIKE.md); admins override per task in aiSettings. */
export const DEFAULT_CHAINS: Record<AiTask, string[]> = {
  tagImage: ['google/gemini-3.8-flash', 'anthropic/claude-haiku-5.5'],
  translate: ['anthropic/claude-sonnet-5.5', 'google/gemini-3.8-flash'],
  draftGuide: ['anthropic/claude-sonnet-5.5', 'google/gemini-3.8-flash'],
  draftProjectStory: ['anthropic/claude-sonnet-5.5', 'google/gemini-3.8-flash'],
  wizardGuide: ['anthropic/claude-sonnet-5.5', 'google/gemini-3.8-flash'],
  // Vision (up to 6 photos) + narration: both models read images (tagImage chain).
  draftProject: ['anthropic/claude-sonnet-5.5', 'google/gemini-3.8-flash'],
  draftCategory: ['anthropic/claude-sonnet-5.5', 'google/gemini-3.8-flash'],
  // #383: one word out of five for a tag name; the cheap pair.
  suggestTagAxis: ['anthropic/claude-haiku-5.5', 'google/gemini-3.8-flash'],
  // Decision 89; tool calling verified for both in the #304 spike.
  agent: ['anthropic/claude-haiku-5.5', 'google/gemini-3.8-flash'],
}

/**
 * Output cap per call (#267). A cap that cuts the JSON off is a billed schema failure, so these are generous: translate
 * fits the longest allowed source (20k chars) into every other locale; reasoning models count thinking tokens here too.
 */
export const MAX_OUTPUT_TOKENS: Record<AiTask, number> = {
  tagImage: 8000,
  translate: 32000,
  draftGuide: 16000,
  draftProjectStory: 8000,
  // Full package: body with tables, FAQ and SEO (spike ai-infra: ~4k output).
  wizardGuide: 16000,
  // Title, a 1–3 paragraph story and five künye fields.
  draftProject: 8000,
  // 600 words + FAQ (~1.5k tokens) with room for a reasoning model's thinking.
  draftCategory: 8000,
  // {"axis":"…"} is a few tokens; the rest is room for a reasoning model's thinking.
  suggestTagAxis: 1500,
  // Per agent step (a tool call or a short answer); the #304 spike's 3-tool command ran within 800.
  agent: 1500,
}

/**
 * Output cap for a translation of `sourceChars` into `locales` languages (~4 chars/token, ×1.5, + 2000 for JSON and
 * slack), at most MAX_OUTPUT_TOKENS.translate. OpenRouter checks the balance against max_tokens × the completion price
 * before it runs a call and answers 402 when short, so a photo's alt/caption must not reserve the full translate cap.
 */
export const translateOutputCap = (sourceChars: number, locales: number) =>
  Math.min(MAX_OUTPUT_TOKENS.translate, 2000 + Math.ceil((sourceChars / 4) * 1.5 * locales))

const clean = (ids: readonly (string | null | undefined)[]) => ids.map((s) => s?.trim() ?? '').filter(Boolean)

/** Model chain for a task: env (AI_<TASK>_MODELS) > admin settings > defaults. */
export function resolveChain(
  task: AiTask,
  settings: Partial<Record<AiTask, readonly (string | null | undefined)[] | null | undefined>>,
  env: Record<string, string | undefined>,
): string[] {
  const fromEnv = clean((env[`AI_${task.toUpperCase()}_MODELS`] ?? '').split(','))
  if (fromEnv.length) return fromEnv
  const fromSettings = clean(settings[task] ?? [])
  return fromSettings.length ? fromSettings : DEFAULT_CHAINS[task]
}

let provider: ReturnType<typeof createOpenRouter> | undefined
/** OpenRouter model with usage accounting (cost comes back in providerMetadata). */
export function openRouterModel(id: string): LanguageModel {
  provider ??= createOpenRouter({
    apiKey: process.env.OPENROUTER_API_KEY,
    headers: { 'HTTP-Referer': process.env.NEXT_PUBLIC_SITE_URL ?? 'https://www.kefkenahsap.com', 'X-Title': 'kefkenahsap.com' },
  })
  return provider(id, { usage: { include: true } })
}

/**
 * Local dev, tests and CI set AI_FAKE_PROVIDER=1: no call reaches OpenRouter. SITE_ENV is set only in deployed images
 * (Dockerfile + docker-compose.dokploy.yml), and there the fake never runs, whatever AI_FAKE_PROVIDER says.
 */
export const isFakeAi = (env: Record<string, string | undefined> = process.env) => env.AI_FAKE_PROVIDER === '1' && !env.SITE_ENV

/** #216: will AI jobs run at all? The admin setting is on and there is a key (or the fake model). */
export const aiAvailable = (enabled: boolean | null | undefined, env: Record<string, string | undefined> = process.env) =>
  enabled !== false && (Boolean(env.OPENROUTER_API_KEY) || isFakeAi(env))

/** The one model getter every AI task uses: OpenRouter, or the deterministic fake (loaded only in fake mode). */
export function aiModel(task: AiTask): (id: string) => Promise<LanguageModel> {
  return async (id) => (isFakeAi() ? (await import('./fake')).fakeModel(task, id) : openRouterModel(id))
}
