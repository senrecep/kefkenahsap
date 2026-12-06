// #348: the job runner starts when the server starts (instrumentation `register()`), not on the first admin/REST request.
// Nothing here makes a request: `register()` alone must queue the 03:00 purgeExpiredLeads schedule and run queued jobs.
import { getPayload, type Payload } from 'payload'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { register } from '@/instrumentation'

let payload: Payload
let shouldAutoRun: Payload['config']['jobs']['shouldAutoRun']

const scheduledPurges = async () =>
  (await payload.count({ collection: 'payload-jobs', where: { taskSlug: { equals: 'purgeExpiredLeads' }, 'meta.scheduled': { equals: true } } })).totalDocs

beforeAll(async () => {
  const { default: config } = await import('@/payload.config')
  // Without crons, like a cached instance that a public page created before any admin request.
  payload = await getPayload({ config: await config })
  await payload.delete({ collection: 'payload-jobs', where: { taskSlug: { equals: 'purgeExpiredLeads' } } })
  // Earlier suites leave queued jobs (e.g. #303 translateDoc) that never ran with the runner off; a round takes the
  // oldest 5, so the job queued below would wait behind them. Int files run serially (fileParallelism: false).
  await payload.delete({ collection: 'payload-jobs', where: { completedAt: { exists: false } } })
  // Vitest turns the runner off (#192); this suite checks that boot starts it, so turn it on here only.
  shouldAutoRun = payload.config.jobs.shouldAutoRun
  payload.config.jobs.shouldAutoRun = () => true
})

afterAll(async () => {
  // The started kick keeps ticking in this worker; with the gate back off its rounds run nothing.
  payload.config.jobs.shouldAutoRun = shouldAutoRun
  vi.unstubAllEnvs()
  await payload.delete({ collection: 'payload-jobs', where: { taskSlug: { equals: 'purgeExpiredLeads' } } })
})

describe('job runner at boot (#348)', () => {
  it('does not start during next build', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs')
    vi.stubEnv('NEXT_PHASE', 'phase-production-build')
    await register()
    await new Promise((r) => setTimeout(r, 500))
    expect(await scheduledPurges()).toBe(0)
  })

  it('register() starts the runner with no request: the KVKK schedule is queued and queued jobs run', async () => {
    // A media id that does not exist: translateMedia finishes at once (Media.NotFound) and is deleted on completion.
    const job = await payload.jobs.queue({ task: 'translateMedia', input: { mediaId: '9876548' } })
    vi.stubEnv('NEXT_RUNTIME', 'nodejs')
    vi.stubEnv('NEXT_PHASE', 'phase-production-server')
    await register()
    await vi.waitFor(
      async () => {
        expect(await scheduledPurges()).toBe(1)
        expect((await payload.count({ collection: 'payload-jobs', where: { id: { equals: job.id } } })).totalDocs).toBe(0)
      },
      { timeout: 15_000, interval: 250 },
    )
  })
})
