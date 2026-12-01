import type { Payload } from 'payload'
import type { DateTimeProvider } from 'tsentials/time'

import { runErrorMessage } from '@/ai/wizard/runs'

/** A job still "processing" this long after its last write is stuck (its process died). */
export const STUCK_AFTER_MS = 15 * 60_000

/**
 * #203: a process that dies mid-job leaves the job `processing`, and Payload then never runs another job with the
 * same concurrency key (`media:<id>`): that photo's translations would stop for good. #272: a scheduled task left
 * processing (purgeExpiredLeads) counts as already scheduled and would never be queued again, so every job is covered.
 * Run at startup (onInit), when the dead process is gone. Returns how many jobs were released back to the queue.
 */
export async function releaseStuckJobs(payload: Payload, clock: DateTimeProvider): Promise<number> {
  const before = new Date(clock.utcNowMs() - STUCK_AFTER_MS).toISOString()
  const { docs } = await payload.update({
    collection: 'payload-jobs',
    where: { processing: { equals: true }, updatedAt: { less_than: before } },
    data: { processing: false },
    depth: 0,
  })
  return docs.length
}

/**
 * #296: a wizard run left `running` by a process that died never finishes, and its job, put back by releaseStuckJobs,
 * must not pay for it again (it only works on `queued` runs). A run still `queued` this late lost its job (it failed
 * before marking the run, or never started); if the job does turn up, it skips the failed run. Marked `failed` with
 * Turkish text; its budget reservation is closed at the estimate (releaseStuckReservations). Run at startup and on
 * every job round (runJobRound), so a restart inside the window does not leave the run preparing. Returns how many.
 */
export async function releaseStuckRuns(payload: Payload, clock: DateTimeProvider): Promise<number> {
  const before = new Date(clock.utcNowMs() - STUCK_AFTER_MS).toISOString()
  const { docs } = await payload.update({
    collection: 'ai-runs',
    where: { status: { in: ['queued', 'running'] }, updatedAt: { less_than: before } },
    data: { status: 'failed', error: runErrorMessage('Run.Stuck') },
    depth: 0,
  })
  return docs.length
}
