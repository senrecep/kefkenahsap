// #348: node-only half of src/instrumentation.ts, so the edge instrumentation bundle never pulls in payload.
const BOOT_ATTEMPTS = 3
const BOOT_RETRY_MS = 5_000

/** A failed start (e.g. Postgres not accepting connections yet) retries in the background; register() never waits on it. */
export async function startJobsAtBoot(attemptsLeft = BOOT_ATTEMPTS): Promise<void> {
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

