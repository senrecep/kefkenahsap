import { APICallError, simulateReadableStream, streamText } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { describe, expect, it } from 'vitest'

import { chainModel } from './chain'

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }
const answering = (text: string) =>
  new MockLanguageModelV4({
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: 'stream-start' as const, warnings: [] },
          { type: 'text-start' as const, id: 't' },
          { type: 'text-delta' as const, id: 't', delta: text },
          { type: 'text-end' as const, id: 't' },
          { type: 'finish' as const, finishReason: { unified: 'stop' as const, raw: undefined }, usage },
        ],
      }),
    }),
  })
const failing = (err: Error) => new MockLanguageModelV4({ doStream: async () => Promise.reject(err) })
const apiError = (statusCode: number) => new APICallError({ message: `HTTP ${statusCode}`, url: 'x', requestBodyValues: {}, statusCode, isRetryable: false })

async function run(models: [MockLanguageModelV4, ...MockLanguageModelV4[]]) {
  let error: unknown
  const r = streamText({ model: chainModel(models), prompt: 'x', maxRetries: 0, onError: ({ error: e }) => void (error = e) })
  return { text: await Promise.resolve(r.text).catch(() => ''), error }
}

describe('chainModel (fallback before the first chunk, #306)', () => {
  it('answers from the first model; the next is never called', async () => {
    const [a, b] = [answering('A'), answering('B')]
    expect((await run([a, b])).text).toBe('A')
    expect(b.doStreamCalls).toHaveLength(0)
  })
  it('a model that fails to start hands the call to the next one', async () => {
    const [a, b, c] = [failing(apiError(500)), failing(new Error('down')), answering('C')]
    expect((await run([a, b, c])).text).toBe('C')
    expect([a.doStreamCalls.length, b.doStreamCalls.length, c.doStreamCalls.length]).toEqual([1, 1, 1])
  })
  it('402 (no OpenRouter credit) stops the chain', async () => {
    const [a, b] = [failing(apiError(402)), answering('B')]
    const r = await run([a, b])
    expect(r.text).toBe('')
    expect(APICallError.isInstance(r.error) && r.error.statusCode).toBe(402)
    expect(b.doStreamCalls).toHaveLength(0)
  })
})
