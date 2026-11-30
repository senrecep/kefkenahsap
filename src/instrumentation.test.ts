// #348 review: a boot start that fails (DB not accepting connections yet) retries, so the runner does not depend on
// someone opening the admin. getPayload and the kick are mocked: this checks only the retry wiring in register().
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const getPayload = vi.fn()
const startJobKick = vi.fn()
vi.mock('payload', () => ({ getPayload }))
vi.mock('@payload-config', () => ({ default: {} }))
vi.mock('@/jobs/kick', () => ({ startJobKick }))

const { register } = await import('@/instrumentation')

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv('NEXT_RUNTIME', 'nodejs')
  vi.stubEnv('NEXT_PHASE', 'phase-production-server')
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  getPayload.mockReset()
  startJobKick.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('register() job runner boot start (#348)', () => {
  it('retries after a failed start and starts the kick once the DB is up', async () => {
    const payload = { id: 'payload' }
    getPayload.mockRejectedValueOnce(new Error('ECONNREFUSED')).mockResolvedValueOnce(payload)
    await register()
    expect(startJobKick).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(startJobKick).toHaveBeenCalledExactlyOnceWith(payload)
    expect(console.error).not.toHaveBeenCalled()
  })

  it('gives up after 3 attempts and logs the fallback to the first admin/REST request', async () => {
    getPayload.mockRejectedValue(new Error('ECONNREFUSED'))
    await register()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(getPayload).toHaveBeenCalledTimes(3)
    expect(startJobKick).not.toHaveBeenCalled()
    expect(console.error).toHaveBeenCalledOnce()
    expect(vi.mocked(console.error).mock.calls[0][0]).toContain('[jobs] could not start the job runner at boot')
  })

  it('does not block register() while waiting to retry', async () => {
    getPayload.mockRejectedValue(new Error('ECONNREFUSED'))
    await register() // resolves with fake timers frozen, so no retry delay is awaited
    expect(getPayload).toHaveBeenCalledTimes(1)
  })
})
