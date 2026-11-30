import type { Access, CollectionBeforeChangeHook } from 'payload'
import { SystemDateTimeProvider } from 'tsentials/time'

import { isAdmin, isStaff } from '@/access'
import { trashTimestamp } from '@/lib/trash/time'

/** #277: the purge clock starts at the server time, never a client-sent (possibly backdated) one (src/lib/trash/time.ts). */
export const serverTrashTime: CollectionBeforeChangeHook = ({ data, operation, originalDoc }) => {
  const deletedAt = trashTimestamp({ operation, sent: data.deletedAt, previous: originalDoc?.deletedAt, clock: SystemDateTimeProvider })
  return deletedAt === undefined ? data : { ...data, deletedAt }
}

/** Payload asks delete access with the trash PATCH's data: staff may trash, only the admin deletes for good (decision 86). */
export const trashOrAdminDelete: Access = (args) => (args.data?.deletedAt ? isStaff(args) : isAdmin(args))
