import { commitTransaction, initTransaction, killTransaction, type CollectionSlug, type PayloadRequest } from 'payload'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'
import { SystemDateTimeProvider, type DateTimeProvider } from 'tsentials/time'

import { bust } from '@/hooks/revalidate'

/**
 * #281 (decision 92, spike #275 §2): moves a document of a drafts collection to the trash by writing only `deleted_at`
 * on the main row and `version_deleted_at` on the latest version row, in one transaction. Payload's own trash PATCH
 * would re-save the latest version (the pending EN AI draft) into the main row and drop it off the site.
 * It skips Payload's hooks, so it does their part: the server time, a trashed doc keeps its first time, and the
 * cache tags. The caller checks the role.
 */
export async function moveToTrash(input: {
  req: PayloadRequest
  collection: CollectionSlug
  id: number
  clock?: DateTimeProvider
  revalidate?: string[]
}): Promise<Result<{ deletedAt: string }>> {
  const { req, collection, id, clock = SystemDateTimeProvider } = input
  const { payload } = req
  const doc = (await payload.findByID({ collection, id, trash: true, depth: 0, disableErrors: true, select: { deletedAt: true }, req })) as { deletedAt?: string | null } | null
  if (!doc) return Result.failure(Err.notFound('Trash.NotFound', `${collection} ${id} not found`))
  if (doc.deletedAt) return Result.success({ deletedAt: doc.deletedAt })

  const deletedAt = clock.utcNow().toISOString()
  const ownsTransaction = await initTransaction(req)
  const written = await Result.tryAsync(
    async () => {
      await payload.db.updateOne({ collection, id, data: { deletedAt }, req })
      const [latest] = (await payload.db.findVersions({ collection, where: { and: [{ parent: { equals: id } }, { latest: { equals: true } }] }, limit: 1, pagination: false, req })).docs
      if (latest) await payload.db.updateVersion({ collection, id: latest.id, versionData: { version: { deletedAt } } as never, req })
    },
    (e) => Err.unexpected('Trash.WriteFailed', String(e)),
  )
  if (!written.ok) {
    if (ownsTransaction) await killTransaction(req)
    return written
  }
  if (ownsTransaction) await commitTransaction(req)
  bust([collection, ...(input.revalidate ?? [])])
  return Result.success({ deletedAt })
}
