import type { Payload, PayloadRequest } from 'payload'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'

import { aiStalled } from '@/lib/media/galeri'

/**
 * #287: which of these photos still have a tagImage job queued or running. A finished job's row is deleted
 * (deleteJobOnComplete), so "no row" never means success; a job that used up its retries keeps its row with hasError.
 * Same filter Payload's runner uses for a job it may still run.
 * Accepted deviation from Result-returning services: like the other direct Payload calls in this file, a DB error throws
 * and Payload's endpoint error handler turns it into a 500.
 */
export async function queuedTagJobs(payload: Payload, req: PayloadRequest, ids: readonly (number | string)[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const { docs } = await payload.find({
    collection: 'payload-jobs',
    where: {
      taskSlug: { equals: 'tagImage' },
      concurrencyKey: { in: ids.map((id) => `media:${id}`) },
      completedAt: { exists: false },
      hasError: { not_equals: true },
    },
    select: { concurrencyKey: true },
    pagination: false,
    depth: 0,
    req,
  })
  return new Set(docs.map((j) => j.concurrencyKey!.slice('media:'.length)))
}

/**
 * #216: "Yeniden dene" on a Galeri card whose AI suggestion failed or is gone. Only a card that shows the failed state
 * (aiStalled: pending, nothing to review, failure recorded, no queued job or untouched for a while) can be retried, so a photo whose job
 * is queued or done is never paid for twice. Clears the failure and queues tagImage again.
 */
export async function retryTagImage(a: { payload: Payload; req: PayloadRequest; id: number | string; aiEnabled: boolean; nowMs: number }): Promise<Result<{ queued: true }>> {
  const { payload, req, id } = a
  if (!a.aiEnabled) return Result.failure(Err.validation('AI.Disabled', 'AI is off'))
  const media = await payload.findByID({ collection: 'media', id, depth: 0, locale: 'tr', disableErrors: true, req })
  if (!media) return Result.failure(Err.notFound('Media.NotFound', `media ${id}`))
  if (!aiStalled(media, a.nowMs, true, (await queuedTagJobs(payload, req, [id])).has(String(id)))) return Result.failure(Err.validation('AI.RetryNotNeeded', `media ${id} is not in a failed state`))
  await payload.update({ collection: 'media', id, locale: 'tr', data: { aiFailure: null }, context: { skipAi: true }, depth: 0, req })
  await payload.jobs.queue({ task: 'tagImage', input: { mediaId: String(id) }, req })
  return Result.success({ queued: true })
}
