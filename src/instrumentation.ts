import type { Instrumentation } from 'next'

/**
 * Boot check: a deployed image (SITE_ENV) never uses the AI fake, even if AI_FAKE_PROVIDER leaked into its env.
 * #348: starts the job runner (src/jobs/kick.ts) at server start, so it runs even if no admin/REST request ever comes
 * (03:00 KVKK retention, queued jobs). Same cached Payload instance the app uses (Payload keeps it on globalThis), so
 * no second pool. Not in `next build`. No `cron: true` here: a failed init would leave Payload's cache marked as
 * crons-started, and the first admin/REST request (`initReq`, `cron: true` → `jobs.autoRun`) could no longer start
 * the runner. A failed start retries twice, 5 s apart; after that it logs and that request starts it, as before.
 * `startJobKick` runs once per process.
 */
export async function register() {
  if (process.env.AI_FAKE_PROVIDER === '1' && process.env.SITE_ENV)
    console.warn(`[ai] AI_FAKE_PROVIDER=1 is ignored because SITE_ENV=${process.env.SITE_ENV}: AI tasks use OpenRouter. Remove AI_FAKE_PROVIDER from this environment.`)
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build') await startJobsAtBoot(BOOT_ATTEMPTS)
}

const BOOT_ATTEMPTS = 3
const BOOT_RETRY_MS = 5_000

/** A failed start (e.g. Postgres not accepting connections yet) retries in the background; register() never waits on it. */
async function startJobsAtBoot(attemptsLeft: number): Promise<void> {
  try {
    const [{ getPayload }, { default: config }, { startJobKick }] = await Promise.all([import('payload'), import('@payload-config'), import('./jobs/kick')])
    startJobKick(await getPayload({ config }))
  } catch (err) {
    if (attemptsLeft > 1) {
      console.warn(`[jobs] job runner boot start failed, retrying in ${BOOT_RETRY_MS / 1000}s`, err)
      setTimeout(() => void startJobsAtBoot(attemptsLeft - 1), BOOT_RETRY_MS).unref()
      return
    }
    // shortcut: after the last retry only the first admin/REST request starts the runner; the owner's post-deploy log
    // check (RUNBOOK, Background jobs) catches this line. Upgrade to an unbounded backoff if it ever shows up.
    console.error('[jobs] could not start the job runner at boot; it starts on the first admin/REST request', err)
  }
}

let report: ((err: unknown, req: { path: string; method: string }, route: string) => boolean) | undefined

/**
 * Server errors (render, route handlers, server actions) → GlitchTip when SENTRY_DSN is set. No client SDK (JS budget).
 * Fire-and-forget: the erroring request never waits on, or fails because of, reporting.
 * shortcut: errors that Payload catches itself (REST/GraphQL endpoints, collection hooks) never reach here; add a Payload
 * `afterError` hook if admin/API 500s need tracking too.
 */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  try {
    const dsn = process.env.SENTRY_DSN
    if (!dsn || process.env.NEXT_RUNTIME !== 'nodejs') return
    if (!report) {
      const [{ createReporter }, { SystemDateTimeProvider }] = await Promise.all([import('./lib/observability/report'), import('tsentials/time')])
      report ??= createReporter({ dsn, environment: process.env.SITE_ENV ?? 'local', clock: SystemDateTimeProvider })
    }
    report(err, request, context.routePath)
  } catch {
    // Reporting must never break the request.
  }
}
