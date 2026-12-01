import { safeJsonParse } from 'tsentials/json'

/** #288: Fotoğraflar sends this many uploads at once (fixed; the issue asks for 2–3). */
export const UPLOAD_CONCURRENCY = 3

/**
 * Runs `work` for every pushed item, at most `limit` at a time, in push order. Items pushed while it runs join the same
 * run. A rejected item never stops the others: `work` records its own failure (the pool only swallows the rejection).
 */
export function createPool<T>(limit: number, work: (item: T) => Promise<unknown>): { push: (...items: T[]) => void } {
  const waiting: T[] = []
  let running = 0
  const next = () => {
    while (running < limit && waiting.length) {
      running++
      work(waiting.shift()!)
        .catch(() => {})
        .finally(() => {
          running--
          next()
        })
    }
  }
  return {
    push: (...items) => {
      waiting.push(...items)
      next()
    },
  }
}

/** One call at a time, in call order: a failed call does not block the next one. */
export function serial(): <R>(fn: () => Promise<R>) => Promise<R> {
  let chain: Promise<unknown> = Promise.resolve()
  return (fn) => {
    const run = chain.then(fn)
    chain = run.catch(() => {})
    return run
  }
}

/**
 * "Yükleniyor… x/N" for the latest run only: a pick after the last run ended starts a new run, and a file that failed
 * in an earlier run (still listed for "Tekrar dene") counts only once it is retried into the current one.
 */
export function runProgress(queue: readonly { run: number; state: string }[]): { done: number; total: number } {
  const run = Math.max(0, ...queue.map((e) => e.run))
  const batch = queue.filter((e) => e.run === run)
  return { done: batch.filter((e) => e.state === 'done').length, total: batch.length }
}

/** localStorage key for the names of files a closed screen did not upload (a File itself cannot be stored). */
export const LEFTOVER_KEY = 'galeri.yuklenmeyen'

/** The stored leftover names; anything that is not a list of names reads as none. */
export function parseLeftover(raw: string | null): string[] {
  const r = safeJsonParse(raw ?? '')
  return r.ok && Array.isArray(r.value) && r.value.every((n) => typeof n === 'string') ? (r.value as string[]) : []
}

/** `names` without one occurrence of each name in `drop` (two files of the same name are two entries). */
export function dropNames(names: readonly string[], drop: readonly string[]): string[] {
  const left = [...names]
  for (const name of drop) {
    const i = left.indexOf(name)
    if (i >= 0) left.splice(i, 1)
  }
  return left
}
