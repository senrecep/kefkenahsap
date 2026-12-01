// #272: the in-process job kick. One round = handleSchedules, then each queue on its own (default first, then
// SEO_RENAME_QUEUE) with its own limit. Scheduled tasks stay scheduled, a queue cannot starve the other, a concurrency
// key is never taken twice, and under Vitest (shouldAutoRun false) the kick runs nothing (#192).
import { getPayload, type Payload } from 'payload'
import { createFakeDateTimeProvider } from 'tsentials/time'
import { beforeAll, describe, expect, it } from 'vitest'

import { createJobKick, JOB_QUEUES, KICK_INTERVAL_MS, runJobRound } from '@/jobs/kick'
import { releaseStuckJobs, STUCK_AFTER_MS } from '@/jobs/releaseStuck'
import { SEO_RENAME_QUEUE } from '@/lib/media/seoName'

let payload: Payload
// Media ids that do not exist: seoRename and translateMedia finish at once with Media.NotFound.
const GHOST = '9876543'

beforeAll(async () => {
  const { default: config } = await import('@/payload.config')
  payload = await getPayload({ config: await config })
  // A round runs every runnable job; unfinished jobs left by earlier suites would use up this suite's queue limits.
  await payload.delete({ collection: 'payload-jobs', where: { completedAt: { exists: false } } })
})

const exists = async (id: number | string) =>
  (await payload.find({ collection: 'payload-jobs', where: { id: { equals: id } }, depth: 0, limit: 1 })).totalDocs === 1

describe('job kick (#272)', () => {
  it('runs nothing while shouldAutoRun is false (test env, #192)', async () => {
    const job = await payload.jobs.queue({ task: 'translateMedia', input: { mediaId: GHOST } })
    await createJobKick(payload)()
    expect(await exists(job.id)).toBe(true)
    await payload.delete({ collection: 'payload-jobs', id: job.id })
  })

  it('keeps queueing purgeExpiredLeads on its schedule (03:00), not running it early', async () => {
    await payload.delete({ collection: 'payload-jobs', where: { taskSlug: { equals: 'purgeExpiredLeads' } } })
    await runJobRound(payload)
    const { docs } = await payload.find({
      collection: 'payload-jobs',
      where: { taskSlug: { equals: 'purgeExpiredLeads' }, 'meta.scheduled': { equals: true } },
      depth: 0,
    })
    expect(docs).toHaveLength(1)
    const waitUntil = new Date(docs[0]!.waitUntil!)
    expect(waitUntil.getTime()).toBeGreaterThan(Date.now())
    expect(waitUntil.getUTCMinutes()).toBe(0)
    // A second round does not queue it twice.
    await runJobRound(payload)
    expect((await payload.count({ collection: 'payload-jobs', where: { taskSlug: { equals: 'purgeExpiredLeads' } } })).totalDocs).toBe(1)
  })

  it('a full SEO queue does not starve the default queue; one round takes well under the 10 s tick', async () => {
    expect(KICK_INTERVAL_MS).toBeLessThanOrEqual(10_000)
    const seoLimit = JOB_QUEUES.find((q) => q.queue === SEO_RENAME_QUEUE)!.limit
    const seo = []
    for (let i = 0; i < seoLimit * 2; i++) {
      seo.push(await payload.jobs.queue({ task: 'seoRename', input: { mediaId: `${GHOST}${i}` }, queue: SEO_RENAME_QUEUE }))
    }
    const translate = await payload.jobs.queue({ task: 'translateMedia', input: { mediaId: GHOST } })
    const started = Date.now()
    await runJobRound(payload)
    expect(Date.now() - started).toBeLessThan(10_000)
    expect(await exists(translate.id)).toBe(false) // done: deleteJobOnComplete
    const left = await Promise.all(seo.map((j) => exists(j.id)))
    expect(left.filter((l) => !l)).toHaveLength(seoLimit) // its own limit, no more
    await runJobRound(payload)
    expect((await Promise.all(seo.map((j) => exists(j.id)))).every((l) => !l)).toBe(true)
  })

  it('never takes the same concurrency key twice in a round', async () => {
    const key = `${GHOST}7`
    const a = await payload.jobs.queue({ task: 'seoRename', input: { mediaId: key }, queue: SEO_RENAME_QUEUE })
    const b = await payload.jobs.queue({ task: 'seoRename', input: { mediaId: key }, queue: SEO_RENAME_QUEUE })
    await runJobRound(payload)
    const left = (await Promise.all([a, b].map((j) => exists(j.id)))).flatMap((e, i) => (e ? [[a, b][i]!] : []))
    expect(left).toHaveLength(1)
    // Released back to the queue (not stuck "processing"), it runs in the next round.
    expect((await payload.findByID({ collection: 'payload-jobs', id: left[0]!.id, depth: 0 })).processing).toBe(false)
    await runJobRound(payload)
    expect(await exists(left[0]!.id)).toBe(false)
  })

  it('a scheduled job left "processing" by a dead process is released, so its schedule is not blocked forever', async () => {
    await runJobRound(payload) // makes sure the scheduled purgeExpiredLeads job exists
    const { docs } = await payload.find({
      collection: 'payload-jobs',
      where: { taskSlug: { equals: 'purgeExpiredLeads' }, 'meta.scheduled': { equals: true } },
      depth: 0,
    })
    const job = docs[0]!
    await payload.update({ collection: 'payload-jobs', id: job.id, data: { processing: true } })
    const later = createFakeDateTimeProvider(new Date(Date.now() + STUCK_AFTER_MS + 60_000))
    expect(await releaseStuckJobs(payload, later)).toBeGreaterThanOrEqual(1)
    expect((await payload.findByID({ collection: 'payload-jobs', id: job.id, depth: 0 })).processing).toBe(false)
  })
})
