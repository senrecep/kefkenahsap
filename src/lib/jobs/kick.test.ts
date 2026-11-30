import { describe, expect, it, vi } from 'vitest'

import { createKicker } from './kick'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((r) => (resolve = r))
  return { promise, resolve }
}

describe('createKicker', () => {
  it('runs 5 simultaneous kicks as a single round', async () => {
    const round = vi.fn(async () => {})
    const kick = createKicker(round, () => {})
    await Promise.all([kick(), kick(), kick(), kick(), kick()])
    expect(round).toHaveBeenCalledTimes(1)
  })

  it('kicks during a round coalesce into exactly one rerun, never in parallel', async () => {
    const gates = [deferred(), deferred()]
    let active = 0
    let maxActive = 0
    let calls = 0
    const kick = createKicker(async () => {
      const gate = gates[calls++]!
      active++
      maxActive = Math.max(maxActive, active)
      await gate.promise
      active--
    }, () => {})

    const first = kick()
    await vi.waitFor(() => expect(calls).toBe(1))
    const during = [kick(), kick(), kick(), kick(), kick()]
    let rerunDone = false
    void during[0]!.then(() => (rerunDone = true))
    gates[0]!.resolve()
    await first
    await vi.waitFor(() => expect(calls).toBe(2))
    // A caller who kicked during the first round waits for the rerun, which sees its job.
    expect(rerunDone).toBe(false)
    gates[1]!.resolve()
    await Promise.all(during)
    expect(calls).toBe(2)
    expect(maxActive).toBe(1)
  })

  it('logs a failed round and keeps working', async () => {
    const onError = vi.fn()
    const round = vi.fn().mockRejectedValueOnce(new Error('db down')).mockResolvedValue(undefined)
    const kick = createKicker(round, onError)
    await expect(kick()).resolves.toBeUndefined()
    await kick()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(round).toHaveBeenCalledTimes(2)
  })

  it('keeps working when the error reporter itself throws', async () => {
    const round = vi.fn().mockRejectedValueOnce(new Error('db down')).mockResolvedValue(undefined)
    const kick = createKicker(round, () => {
      throw new Error('logger broke')
    })
    await kick()
    await kick()
    expect(round).toHaveBeenCalledTimes(2)
  })
})
