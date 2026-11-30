import type { Payload } from 'payload'

import { createKicker } from '@/lib/jobs/kick'
import { SEO_RENAME_QUEUE } from '@/lib/media/seoName'

/**
 * #272: per-round limits. `run()` starts its whole batch at once, so the default queue's limit is also the cap on
 * parallel AI calls (tagImage, translateMedia). seoRename (S3 copies, no AI) has its own queue so a bulk approve never
 * delays them. Queues run one after the other: a photo can have a job in each under the same `media:<id>` key, and two
 * concurrent `run()` calls could both take it (Payload's claim is not atomic).
 */
export const JOB_QUEUES = [
  { queue: 'default', limit: 5 },
  { queue: SEO_RENAME_QUEUE, limit: 10 },
] as const

/** A queued job waits at most this long, plus the round in front of it. */
export const KICK_INTERVAL_MS = 10_000

/** Queues due scheduled tasks (KVKK retention), then runs each queue with its own limit. */
export async function runJobRound(payload: Payload): Promise<void> {
  // A failed schedule pass must not stop the queued jobs from running.
  await payload.jobs.handleSchedules({ allQueues: true }).catch((err: unknown) => payload.logger.error({ err }, 'jobs: handleSchedules failed'))
  for (const { queue, limit } of JOB_QUEUES) await payload.jobs.run({ queue, limit })
}

/** The serial, coalescing kick for this payload, gated by `jobs.shouldAutoRun` (false under Vitest, #192). */
export function createJobKick(payload: Payload): () => Promise<void> {
  return createKicker(
    async () => {
      if ((await payload.config.jobs.shouldAutoRun?.(payload)) === false) return
      await runJobRound(payload)
    },
    (err) => payload.logger.error({ err }, 'jobs: kick round failed'),
  )
}

let kick: (() => Promise<void>) | undefined

/**
 * Starts this process's job runner: a round now and every KICK_INTERVAL_MS. The only caller of `jobs.run` in the app,
 * so rounds never overlap. Called from `jobs.autoRun`, i.e. only where Payload itself would start its crons (a Next
 * server, never `next build`, migrations or scripts). Assumes one app replica (docs/PLAN.md §3.3, docs/RUNBOOK.md).
 */
export function startJobKick(payload: Payload): void {
  if (kick) return
  const k = (kick = createJobKick(payload))
  setInterval(() => void k(), KICK_INTERVAL_MS).unref()
  void k()
}

/** Run queued jobs now instead of at the next tick. Only for jobs already committed; a no-op where the runner is off. */
export function kickJobs(): void {
  void kick?.()
}
