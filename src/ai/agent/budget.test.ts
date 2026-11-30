import { describe, expect, it } from 'vitest'

import { firstStepInputTokens, nextStepInputTokens, stepCost, stepEstimate, TOOL_DEFS_TOKENS } from './budget'

const prices = new Map([
  ['a', { prompt: 1e-6, completion: 2e-6 }],
  ['b', { prompt: 3e-6, completion: 6e-6 }],
])

describe('agent step budget (#306: one reservation row per message, grown step by step)', () => {
  it('a step is reserved as every chain model answering once at the dearest price and the full output cap', () => {
    // a: 1000·1e-6 + 100·2e-6 = 0.0012; b: 1000·3e-6 + 100·6e-6 = 0.0036 → 2 models × 0.0036
    expect(stepEstimate(['a', 'b'], prices, 1000, 100)).toBeCloseTo(0.0072, 10)
  })
  it('the first step counts the tool definitions on top of system + messages (~4 chars per token)', () => {
    expect(TOOL_DEFS_TOKENS).toBe(4000)
    expect(firstStepInputTokens('x'.repeat(400), [{ role: 'user', content: 'y'.repeat(400) }])).toBe(200 + 4000)
  })
  it('the next step reads the last one: its input, its output and the tool results it added', () => {
    expect(nextStepInputTokens({ inputTokens: 5000, outputTokens: 50, toolResultChars: 400 }, 4200, 100)).toBe(5000 + 50 + 100)
    // No usage reported: fall back to the last estimate and the full output cap.
    expect(nextStepInputTokens({ inputTokens: undefined, outputTokens: undefined, toolResultChars: 400 }, 4200, 100)).toBe(4200 + 100 + 100)
  })
  it('a step costs what OpenRouter reported, else its tokens at the catalog (or flat) price', () => {
    const usage = { inputTokens: 1000, outputTokens: 100 }
    expect(stepCost({ modelId: 'b', usage, providerMetadata: { openrouter: { usage: { cost: 0.003 } } } }, prices)).toBe(0.003)
    expect(stepCost({ modelId: 'b', usage }, prices)).toBeCloseTo(0.0036, 10)
    // Flat rate (3e-6 / 15e-6): 0.003 + 0.0015
    expect(stepCost({ modelId: 'unknown', usage }, prices)).toBeCloseTo(0.0045, 10)
  })
})
