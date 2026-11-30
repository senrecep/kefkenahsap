/**
 * #272: serial, coalescing trigger for the job runner. Rounds never overlap (one promise chain). Every kick made before
 * the queued round starts shares it; a kick made while a round runs queues exactly one more round, so a job queued
 * during a round is picked up right after it. A failed round is reported and the chain goes on.
 */
export function createKicker(round: () => Promise<void>, onError: (err: unknown) => void): () => Promise<void> {
  let tail: Promise<void> = Promise.resolve()
  let queued: Promise<void> | null = null
  return () => {
    if (queued) return queued
    const next = tail.then(() => {
      queued = null
      // A throwing onError must not leave the chain rejected (every later round would be skipped).
      return round().catch(onError).catch(() => {})
    })
    queued = tail = next
    return next
  }
}
