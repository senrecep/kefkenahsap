import { MockLanguageModelV4 } from 'ai/test'
import { describe, expect, it } from 'vitest'

import { runStructured } from '../run'
import { SUGGEST_TAG_AXIS_PROMPT_VERSION, suggestTagAxisInput, SuggestTagAxisSchema, suggestTagAxisSystem } from './suggestTagAxis'

// #383 (decision 102): the AI suggests a hand-typed tag's axis; the five axes of Tags.axis, nothing else.
describe('SuggestTagAxisSchema', () => {
  it('accepts each of the five Tags axes', () => {
    for (const axis of ['type', 'wood', 'setting', 'finish', 'stage']) expect(SuggestTagAxisSchema.safeParse({ axis }).success).toBe(true)
  })

  it('refuses an axis Tags does not have, and a missing one', () => {
    expect(SuggestTagAxisSchema.safeParse({ axis: 'color' }).success).toBe(false)
    expect(SuggestTagAxisSchema.safeParse({}).success).toBe(false)
  })

  it('drops anything outside the schema', () => {
    const r = SuggestTagAxisSchema.safeParse({ axis: 'wood', name: 'Iroko', _status: 'published' })
    expect(r.success && r.data).toEqual({ axis: 'wood' })
  })
})

describe('suggestTagAxisSystem / suggestTagAxisInput', () => {
  it('names every axis value with its meaning, and the version is pinned', () => {
    const s = suggestTagAxisSystem()
    for (const axis of ['type', 'wood', 'setting', 'finish', 'stage']) expect(s).toContain(`"${axis}"`)
    expect(SUGGEST_TAG_AXIS_PROMPT_VERSION).toBe('suggestTagAxis@1')
  })

  it('sends the name as JSON, so quotes in it cannot break out of the message', () => {
    expect(JSON.parse(suggestTagAxisInput('Çam "emprenyeli"'))).toEqual({ name: 'Çam "emprenyeli"' })
  })
})

describe('suggestTagAxis through runStructured (fake provider)', () => {
  const answer = (text: string) =>
    new MockLanguageModelV4({
      doGenerate: {
        content: [{ type: 'text', text }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: { inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } },
        warnings: [],
      } as never,
    })
  const run = (text: string) =>
    runStructured({ chain: ['m'], getModel: () => answer(text), schema: SuggestTagAxisSchema, system: suggestTagAxisSystem(), prompt: suggestTagAxisInput('Iroko'), maxOutputTokens: 1000, maxRetries: 0 })

  it('repairs a fenced answer with a trailing comma', async () => {
    const r = await run('```json\n{"axis":"wood",}\n```')
    expect(r.ok && { axis: r.value.output.axis, repaired: r.value.attempts[0]?.repaired }).toEqual({ axis: 'wood', repaired: true })
  })

  it('an unknown axis fails the chain instead of reaching the card', async () => {
    const r = await run('{"axis":"renk"}')
    expect(r.ok).toBe(false)
  })
})
