import type { PayloadRequest } from 'payload'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'

import { bust } from '@/hooks/revalidate'
import { liveLocales } from '@/lib/publish/notify'
import { notifyLocales } from '@/lib/publish/notifyLocales'
import type { PublishCollection } from '@/lib/publish/publishDoc'

import { TRASH_REVALIDATE, writeTrashColumns } from './move'

/**
 * #283 (decision 92): takes a doc of a drafts collection out of the trash by setting the trash columns back to null.
 * Nothing is re-saved, so the doc is exactly as it was before: a published doc is live again (only the languages that
 * were live), a draft stays a draft, a pending EN AI draft stays a draft. No publishDoc: that would save the latest
 * version, the pending draft, into the main row (spike #275 §2). It skips Payload's hooks, so it busts the cache tags
 * and tells the owner what is live again itself. The caller checks the role. Media, tags and references have no drafts
 * and restore through Payload's own path.
 */
export async function restoreFromTrash(input: { req: PayloadRequest; collection: PublishCollection; id: number }): Promise<Result<{ restored: boolean }>> {
  const { req, collection, id } = input
  const doc = (await req.payload.findByID({ collection, id, trash: true, depth: 0, disableErrors: true, select: { deletedAt: true }, req })) as { deletedAt?: string | null } | null
  if (!doc) return Result.failure(Err.notFound('Trash.NotFound', `${collection} ${id} not found`))
  if (!doc.deletedAt) return Result.success({ restored: false })

  const written = await writeTrashColumns({ req, collection, id, deletedAt: null })
  if (!written.ok) return written
  bust([collection, ...(TRASH_REVALIDATE[collection] ?? [])])
  // Best effort: the restore is written; a failed notice is logged, never the restore's failure.
  const notified = await Result.tryAsync(
    () => notifyLocales(req, collection, id, liveLocales),
    (e) => Err.unexpected('Trash.NotifyFailed', String(e)),
  )
  if (!notified.ok) req.payload.logger.error({ err: notified.errors[0]?.description, collection, id }, 'restore notification failed')
  return Result.success({ restored: true })
}
