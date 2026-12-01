import type { CollectionSlug, Payload, PayloadRequest, TaskConfig, Where } from 'payload'
import { SystemDateTimeProvider, type DateTimeProvider } from 'tsentials/time'

import { createReporter } from '@/lib/observability/report'
import { purgeCutoff, purgeOrder } from '@/lib/trash/purge'

let report: ReturnType<typeof createReporter> | undefined

/**
 * #280 (decision 69): deletes for good what has been in the trash for more than 7 days, media last (src/lib/trash/purge.ts).
 * Both `trash: true` (else Payload skips trashed docs) and the deletedAt cutoff (else live docs go too) are required.
 * The collections' own delete hooks still run: tombstone (#279), S3 delete, CDN purge. Each doc is deleted by id in its
 * own transaction (a bulk delete shares one, so one DB error would roll back the others after their files are gone);
 * a failed doc is logged and reported, stays in the trash for the next run, and the rest go on.
 * #292: "Çöpü boşalt" passes `{ deletedAt: { exists: true } }`: the whole trash, still never a live doc.
 */
export async function runPurgeTrash(payload: Payload, clock: DateTimeProvider, req?: PayloadRequest, where: Where = { deletedAt: { less_than: purgeCutoff(clock) } }): Promise<number> {
  let deleted = 0
  for (const collection of purgeOrder(payload.config.collections) as CollectionSlug[]) {
    const expired = await payload.find({ collection, where, trash: true, depth: 0, pagination: false, select: {}, req })
    let n = 0
    for (const { id } of expired.docs) {
      try {
        await payload.delete({ collection, id, trash: true, depth: 0, req })
        n++
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        payload.logger.error({ id, collection, msg: `purgeTrash: not deleted: ${msg}` })
        const dsn = process.env.SENTRY_DSN
        if (!dsn) continue
        report ??= createReporter({ dsn, environment: process.env.SITE_ENV ?? 'local', clock: SystemDateTimeProvider })
        report(new Error(`Trash.PurgeFailed: ${collection} ${id}: ${msg}`), { path: '(job)', method: '(job)' }, 'jobs.purgeTrash')
      }
    }
    deleted += n
    if (n) payload.logger.info(`purgeTrash: ${collection}: ${n} deleted for good`)
  }
  return deleted
}

export const purgeTrash: TaskConfig<'purgeTrash'> = {
  slug: 'purgeTrash',
  schedule: [{ cron: '30 3 * * *', queue: 'default' }],
  outputSchema: [{ name: 'deleted', type: 'number' }],
  handler: async ({ req }) => ({ output: { deleted: await runPurgeTrash(req.payload, SystemDateTimeProvider, req) } }),
}
