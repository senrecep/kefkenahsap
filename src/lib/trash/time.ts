import type { DateTimeProvider } from 'tsentials/time'

/** Decision 69: a document stays in the trash for 7 days from its server-written `deletedAt`. */
export const TRASH_DAYS = 7

/**
 * #277: the `deletedAt` to store. The purge job deletes 7 days after it (decision 69), so the client never sets it:
 * trashing writes the server time, a trashed document keeps its first time, restore (null) clears it.
 * `undefined` = the write does not touch it.
 */
export function trashTimestamp(input: {
  operation: 'create' | 'update'
  sent: unknown
  previous: string | null | undefined
  clock: DateTimeProvider
}): string | null | undefined {
  const { operation, sent, previous, clock } = input
  if (sent === undefined) return undefined
  if (!sent || operation === 'create') return null
  return previous || clock.utcNow().toISOString()
}
