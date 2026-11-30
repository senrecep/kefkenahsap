import type { CollectionSlug, Payload, PayloadRequest, TaskConfig } from 'payload'
import { SystemDateTimeProvider, type DateTimeProvider } from 'tsentials/time'

import { createReporter } from '@/lib/observability/report'
import { purgeCutoff, purgeOrder } from '@/lib/trash/purge'

let report: ReturnType<typeof createReporter> | undefined

/**
 * #280 (decision 69): deletes for good what has been in the trash for more than 7 days, media last (src/lib/trash/purge.ts).
 * Both `trash: true` (else Payload skips trashed docs) and the deletedAt cutoff (else live docs go too) are required.
 * The collections' own delete hooks still run: tombstone (#279), S3 delete, CDN purge. A failed doc is logged and
 * reported; the rest go on.
 */
export async function runPurgeTrash(payload: Payload, clock: DateTimeProvider, req?: PayloadRequest): Promise<number> {
  const cutoff = purgeCutoff(clock)
  let deleted = 0
  for (const collection of purgeOrder(payload.config.collections) as CollectionSlug[]) {
    const r = await payload.delete({ collection, where: { deletedAt: { less_than: cutoff } }, trash: true, depth: 0, req })
    deleted += r.docs.length
    if (r.docs.length) payload.logger.info(`purgeTrash: ${collection}: ${r.docs.length} deleted for good`)
    for (const e of r.errors) {
      payload.logger.error({ id: e.id, collection, msg: `purgeTrash: not deleted: ${e.message}` })
      const dsn = process.env.SENTRY_DSN
      if (!dsn) continue
      report ??= createReporter({ dsn, environment: process.env.SITE_ENV ?? 'local', clock: SystemDateTimeProvider })
      report(new Error(`Trash.PurgeFailed: ${collection} ${e.id}: ${e.message}`), { path: '(job)', method: '(job)' }, 'jobs.purgeTrash')
    }
  }
  return deleted
}

export const purgeTrash: TaskConfig<'purgeTrash'> = {
  slug: 'purgeTrash',
  schedule: [{ cron: '30 3 * * *', queue: 'default' }],
  outputSchema: [{ name: 'deleted', type: 'number' }],
  handler: async ({ req }) => ({ output: { deleted: await runPurgeTrash(req.payload, SystemDateTimeProvider, req) } }),
}
