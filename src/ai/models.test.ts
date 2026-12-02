import { describe, expect, it } from 'vitest'

import { routing } from '@/i18n/routing'
import { AI_TASKS, aiModel, DEFAULT_CHAINS, isFakeAi, MAX_OUTPUT_TOKENS, resolveChain, translateOutputCap } from './models'
import { MAX_SOURCE_CHARS } from './translate/run'

describe('resolveChain (env > admin settings > defaults)', () => {
  it('uses the defaults from docs/SPIKE.md', () => {
    expect(DEFAULT_CHAINS.tagImage).toEqual(['google/gemini-3.8-flash', 'anthropic/claude-haiku-5.5'])
    expect(DEFAULT_CHAINS.translate).toEqual(['anthropic/claude-sonnet-5.5', 'google/gemini-3.8-flash'])
    expect(resolveChain('tagImage', {}, {})).toEqual(DEFAULT_CHAINS.tagImage)
  })
  it('admin settings override defaults (blank entries ignored)', () => {
    expect(resolveChain('tagImage', { tagImage: ['x/a', ' ', 'x/b'] }, {})).toEqual(['x/a', 'x/b'])
  })
  it('env overrides everything (comma separated)', () => {
    expect(resolveChain('tagImage', { tagImage: ['x/a'] }, { AI_TAGIMAGE_MODELS: 'e/1, e/2' })).toEqual(['e/1', 'e/2'])
  })
})

describe('aiModel (the one getter every task uses)', () => {
  it('answers from the fake under AI_FAKE_PROVIDER=1 (tests), keeping the requested model id', async () => {
    expect(process.env.AI_FAKE_PROVIDER).toBe('1')
    const m = (await aiModel('translate')('x/picked-in-admin')) as unknown as { provider: string; modelId: string }
    expect(m.provider).toBe('fake')
    expect(m.modelId).toBe('x/picked-in-admin')
  })
  it('the agent runs on Haiku 5.5, then Gemini 3.8 Flash (decision 89)', () => {
    expect(resolveChain('agent', {}, {})).toEqual(['anthropic/claude-haiku-5.5', 'google/gemini-3.8-flash'])
    expect(AI_TASKS).toContain('agent')
  })
  it('has a default chain for every task, including draftProjectStory', () => {
    expect(resolveChain('draftProjectStory', {}, {})).toEqual(['anthropic/claude-sonnet-5.5', 'google/gemini-3.8-flash'])
  })
})

describe('isFakeAi: the fake never runs in a deployed image', () => {
  it('on only with AI_FAKE_PROVIDER=1 and no SITE_ENV', () => {
    expect(isFakeAi({ AI_FAKE_PROVIDER: '1' })).toBe(true)
    expect(isFakeAi({})).toBe(false)
    expect(isFakeAi({ AI_FAKE_PROVIDER: 'true' })).toBe(false)
  })
  it('SITE_ENV (development or production image) wins over AI_FAKE_PROVIDER', () => {
    expect(isFakeAi({ AI_FAKE_PROVIDER: '1', SITE_ENV: 'production' })).toBe(false)
    expect(isFakeAi({ AI_FAKE_PROVIDER: '1', SITE_ENV: 'development' })).toBe(false)
  })
})

describe('MAX_OUTPUT_TOKENS (every task has a cap; a cap that truncates is a billed failure)', () => {
  it('is set for every task', () => {
    for (const t of AI_TASKS) expect(MAX_OUTPUT_TOKENS[t]).toBeGreaterThan(0)
  })
  it('translate fits the longest allowed source into every other locale (~4 chars/token, ×1.5)', () => {
    expect(MAX_OUTPUT_TOKENS.translate).toBeGreaterThanOrEqual((MAX_SOURCE_CHARS / 4) * 1.5 * (routing.locales.length - 1))
  })
  it('draftGuide leaves room for a long guide (spike: ~4k output tokens)', () => {
    expect(MAX_OUTPUT_TOKENS.draftGuide).toBeGreaterThanOrEqual(8000)
  })
  it('wizardGuide (#295) is a task with Sonnet first (spike ai-infra: ~4k output with tables and FAQ)', () => {
    expect(AI_TASKS).toContain('wizardGuide')
    expect(resolveChain('wizardGuide', {}, {})).toEqual(['anthropic/claude-sonnet-5.5', 'google/gemini-3.8-flash'])
    expect(MAX_OUTPUT_TOKENS.wizardGuide).toBeGreaterThanOrEqual(8000)
  })
  it('draftCategory (#302) is a task with Sonnet first; 600 words + FAQ fit its cap', () => {
    expect(AI_TASKS).toContain('draftCategory')
    expect(resolveChain('draftCategory', {}, {})).toEqual(['anthropic/claude-sonnet-5.5', 'google/gemini-3.8-flash'])
    expect(MAX_OUTPUT_TOKENS.draftCategory).toBeGreaterThanOrEqual(4000)
  })
  it('suggestTagAxis (#383) is a cheap text task: Haiku first, a small cap with room for thinking', () => {
    expect(AI_TASKS).toContain('suggestTagAxis')
    expect(resolveChain('suggestTagAxis', {}, {})).toEqual(['anthropic/claude-haiku-5.5', 'google/gemini-3.8-flash'])
    expect(MAX_OUTPUT_TOKENS.suggestTagAxis).toBeGreaterThanOrEqual(1000)
    expect(MAX_OUTPUT_TOKENS.suggestTagAxis).toBeLessThanOrEqual(2000)
  })
})

// OpenRouter checks the balance against max_tokens × completion price before the call (402 when short), so a short
// photo caption must not reserve the full translate cap.
describe('translateOutputCap (scales with the source; never above the translate cap)', () => {
  it('a short alt/caption into 1 locale reserves the 2000-token floor plus its own size', () => {
    // 400 chars → 100 tokens × 1.5 × 1 locale = 150, + 2000 floor
    expect(translateOutputCap(400, 1)).toBe(2150)
  })
  it('grows with the number of target locales', () => {
    // 400 chars → 100 × 1.5 × 4 = 600, + 2000
    expect(translateOutputCap(400, 4)).toBe(2600)
  })
  it('a long caption is never cut below its size, and never exceeds MAX_OUTPUT_TOKENS.translate', () => {
    // 20k chars → 5000 × 1.5 × 2 = 15000, + 2000
    expect(translateOutputCap(20_000, 2)).toBe(17_000)
    expect(translateOutputCap(1_000_000, 4)).toBe(MAX_OUTPUT_TOKENS.translate)
  })
})
