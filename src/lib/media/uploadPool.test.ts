import { describe, expect, it } from 'vitest'

import { createPool, dropNames, parseLeftover, runProgress, serial, UPLOAD_CONCURRENCY } from './uploadPool'

function deferred() {
  let resolve!: () => void
  let reject!: (e: Error) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
const tick = () => new Promise((r) => setTimeout(r, 0))

describe('createPool (#288)', () => {
  it('Fotoğraflar uploads 3 files at a time', () => {
    expect(UPLOAD_CONCURRENCY).toBe(3)
  })

  it('runs at most 3 at once; the 4th starts only when one of the first 3 settles', async () => {
    const jobs = Array.from({ length: 6 }, deferred)
    const started: number[] = []
    const pool = createPool<number>(3, (i) => {
      started.push(i)
      return jobs[i]!.promise
    })
    pool.push(0, 1, 2, 3, 4, 5)
    await tick()
    expect(started).toEqual([0, 1, 2])
    jobs[1]!.resolve()
    await tick()
    expect(started).toEqual([0, 1, 2, 3])
    jobs[0]!.resolve()
    jobs[2]!.resolve()
    await tick()
    expect(started).toEqual([0, 1, 2, 3, 4, 5])
  })

  it('a failed upload does not stop the others', async () => {
    const done: number[] = []
    const pool = createPool<number>(3, async (i) => {
      if (i === 1) throw new Error('Yüklenemedi')
      done.push(i)
    })
    pool.push(0, 1, 2, 3, 4)
    await tick()
    await tick()
    expect(done.sort()).toEqual([0, 2, 3, 4])
  })

  it('files added mid-run join the same pool, still at most 3 in flight; a retried item runs again', async () => {
    let running = 0
    let peak = 0
    const gates = new Map<string, ReturnType<typeof deferred>>()
    const runs: string[] = []
    const pool = createPool<string>(3, async (name) => {
      runs.push(name)
      peak = Math.max(peak, ++running)
      const g = deferred()
      gates.set(name, g)
      await g.promise.finally(() => running--)
    })
    pool.push('a', 'b')
    await tick()
    pool.push('c', 'd', 'e')
    await tick()
    expect(runs).toEqual(['a', 'b', 'c'])
    gates.get('a')!.reject(new Error('ağ'))
    await tick()
    expect(runs).toEqual(['a', 'b', 'c', 'd'])
    pool.push('a')
    // Let every open upload finish until nothing new starts.
    for (let i = 0; i < 4; i++) {
      for (const g of gates.values()) g.resolve()
      await tick()
    }
    expect(peak).toBe(3)
    expect(runs).toEqual(['a', 'b', 'c', 'd', 'e', 'a'])
  })
})

describe('serial', () => {
  it('runs one call at a time, in call order, and keeps going after a failure', async () => {
    const one = serial()
    const log: string[] = []
    const first = deferred()
    const a = one(async () => {
      log.push('a start')
      await first.promise
      log.push('a end')
    })
    const b = one(async () => {
      log.push('b')
      throw new Error('x')
    })
    const c = one(async () => log.push('c'))
    await tick()
    expect(log).toEqual(['a start'])
    first.resolve()
    await a
    await expect(b).rejects.toThrow('x')
    await c
    expect(log).toEqual(['a start', 'a end', 'b', 'c'])
  })
})

describe('parseLeftover', () => {
  it('reads back the names of files a closed screen did not upload', () => {
    expect(parseLeftover('["image.jpg","bahce.heic"]')).toEqual(['image.jpg', 'bahce.heic'])
  })

  it('anything else in storage reads as nothing left', () => {
    for (const raw of [null, '', 'not json', '{}', '[1,2]', '"image.jpg"', '[]']) expect(parseLeftover(raw)).toEqual([])
  })
})

describe('dropNames', () => {
  it('removes one stored name per finished file, so a second file of the same name stays listed', () => {
    expect(dropNames(['image.jpg', 'bahce.jpg', 'image.jpg'], ['image.jpg'])).toEqual(['bahce.jpg', 'image.jpg'])
    expect(dropNames(['image.jpg', 'bahce.jpg', 'image.jpg'], ['image.jpg', 'image.jpg', 'yok.jpg'])).toEqual(['bahce.jpg'])
  })
})

describe('runProgress', () => {
  it('counts only the latest run: a failed file left from the last run is not part of the new total', () => {
    // Run 1: 3 files, 1 failed (its 2 done rows were cleared by the fresh pick). Run 2: 2 new files, both uploaded.
    const queue = [
      { run: 1, state: 'error' as const },
      { run: 2, state: 'done' as const },
      { run: 2, state: 'done' as const },
    ]
    expect(runProgress(queue)).toEqual({ done: 2, total: 2 })
  })

  it('a file retried into the latest run counts there', () => {
    expect(runProgress([{ run: 2, state: 'done' as const }, { run: 2, state: 'waiting' as const }, { run: 1, state: 'error' as const }])).toEqual({ done: 1, total: 2 })
  })

  it('an empty list has nothing to count', () => {
    expect(runProgress([])).toEqual({ done: 0, total: 0 })
  })
})
