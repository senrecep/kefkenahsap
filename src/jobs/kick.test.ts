import type { Payload } from 'payload'
import { afterEach, describe, expect, it, vi } from 'vitest'

// Rounds are no-ops: shouldAutoRun false, as under Vitest (#192).
const payload = { config: { jobs: { shouldAutoRun: async () => false } }, logger: { error: () => {} } } as unknown as Payload

afterEach(() => {
  vi.restoreAllMocks()
  delete (globalThis as { __jobKick?: unknown }).__jobKick
})

describe('startJobKick', () => {
  it('starts one interval per process even when the module is re-evaluated (dev HMR)', async () => {
    const setInterval = vi.spyOn(globalThis, 'setInterval')
    ;(await import('./kick')).startJobKick(payload)
    vi.resetModules()
    ;(await import('./kick')).startJobKick(payload)
    expect(setInterval).toHaveBeenCalledTimes(1)
    clearInterval(setInterval.mock.results[0]!.value as NodeJS.Timeout)
  })
})
