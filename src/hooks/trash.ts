import { APIError, type Access, type CollectionBeforeChangeHook } from 'payload'
import { SystemDateTimeProvider } from 'tsentials/time'

import { isAdmin, isStaff, roleOf } from '@/access'
import { trashTimestamp } from '@/lib/trash/time'

/** #277: the purge clock starts at the server time, never a client-sent (possibly backdated) one (src/lib/trash/time.ts). */
export const serverTrashTime: CollectionBeforeChangeHook = ({ data, operation, originalDoc }) => {
  const deletedAt = trashTimestamp({ operation, sent: data.deletedAt, previous: originalDoc?.deletedAt, clock: SystemDateTimeProvider })
  return deletedAt === undefined ? data : { ...data, deletedAt }
}

/** Payload asks delete access with the trash PATCH's data: staff may trash, only the admin deletes for good (decision 86). */
export const trashOrAdminDelete: Access = (args) => (args.data?.deletedAt ? isStaff(args) : isAdmin(args))

/**
 * #281, decision 93: on a drafts collection Payload's Restore re-saves the latest (EN AI) draft into the main row and
 * restores as draft by default (spike #275 §2), so only the admin may use it; the editor restores through the seam
 * (POST /api/<collection>/:id/restore, #283), and no longer sees Payload's button (staffUpdatesUntrashed).
 * Scripts and the local API (no user) pass.
 */
export const adminRestoresOnly: CollectionBeforeChangeHook = ({ data, originalDoc, req }) => {
  if (originalDoc?.deletedAt && data.deletedAt === null && req.user && roleOf(req.user) !== 'admin')
    throw Object.assign(new APIError('Bu kaydı çöp kutusundan şimdilik yalnızca yönetici geri yükleyebilir.', 403, undefined, true), { name: 'APIError' })
  return data
}
