import type { Payload } from 'payload'
import { SystemDateTimeProvider } from 'tsentials/time'

import { createKicker } from '@/lib/jobs/kick'
import { releaseStuckRuns } from '@/jobs/releaseStuck'
import { WIZARD_QUEUE } from '@/ai/wizard/runs'
import { SEO_RENAME_QUEUE } from '@/lib/media/seoName'

/**
 * #272: per-round limits. `run()` starts its whole batch at once, so the default queue's limit is also the cap on
 * parallel AI calls (tagImage, translateMedia). seoRename (S3 copies, no AI) has its own queue so a bulk approve never
 * delays them. Queues run one after the other: a photo can have a job in each under the same `media:<id>` key, and two
 * concurrent `run()` calls could both take it (Payload's claim is not atomic).
 */
export const JOB_QUEUES = [
  { queue: 'default', limit: 5 },
  { queue: SEO_RENAME_QUEUE, limit: 50 },
  // #296: wizard runs (one paid call each) never wait behind a bulk of photo jobs.
  { queue: WIZARD_QUEUE, limit: 3 },
] as const

/**
 * A queued job waits at most this long, plus the round in front of it. No kick from afterChange hooks: they queue before
 * the save commits, so an immediate round could run a job against the old document. kickJobs() is only for rows already committed.
 */
export const KICK_INTERVAL_MS = 10_000

/** Queues due scheduled tasks (KVKK retention), then runs each queue with its own limit. */
export async function runJobRound(payload: Payload): Promise<void> {
  // A failed schedule pass must not stop the queued jobs from running.
  await payload.jobs.handleSchedules({ allQueues: true }).catch((err: unknown) => payload.logger.error({ err }, 'jobs: handleSchedules failed'))
  // #296: not only at startup: a restart inside the stuck window would otherwise leave a run "Hazırlanıyor" until the next one.
  await releaseStuckRuns(payload, SystemDateTimeProvider).catch((err: unknown) => payload.logger.error({ err }, 'jobs: releaseStuckRuns failed'))
  // Each queue on its own: one queue's failing run must not starve the other.
  for (const { queue, limit } of JOB_QUEUES)
    await payload.jobs.run({ queue, limit }).catch((err: unknown) => payload.logger.error({ err, queue }, 'jobs: run failed'))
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

// On globalThis, like Payload's own cached instance: a dev HMR re-evaluation of this module must not start a second runner.
const g = globalThis as { __jobKick?: () => Promise<void> }

/**
 * Starts this process's job runner: a round now and every KICK_INTERVAL_MS. The only caller of `jobs.run` in the app,
 * so rounds never overlap. Called at server start (src/instrumentation.ts, #348) and from `jobs.autoRun`, i.e. where Payload
 * starts its crons: the first admin/REST request (`initReq` passes `cron: true`); never `next build`, migrations or scripts. Assumes one app replica (docs/PLAN.md §3.3, docs/RUNBOOK.md).
 */
export function startJobKick(payload: Payload): void {
  if (g.__jobKick) return
  const k = (g.__jobKick = createJobKick(payload))
  setInterval(() => void k(), KICK_INTERVAL_MS).unref()
  void k()
}

/** #287: one more round now (coalesced with a pending one), when this process's runner has started. No-op otherwise. */
export function kickJobs(): void {
  void g.__jobKick?.()
}
