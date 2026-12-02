import type { Payload, PayloadRequest, TaskConfig } from 'payload'
import { SystemDateTimeProvider, type DateTimeProvider } from 'tsentials/time'

/**
 * #381 (decision 100): deletes agent cards (#305) still `pending` after their expiresAt; nobody can confirm them any
 * more. Finished rows (executed, rejected, failed, expired) are the audit log and stay.
 */
export async function runPurgeAgentActions(payload: Payload, clock: DateTimeProvider, req?: PayloadRequest): Promise<number> {
  const res = await payload.delete({
    collection: 'agent-actions',
    where: { and: [{ status: { equals: 'pending' } }, { expiresAt: { less_than: clock.utcNow().toISOString() } }] },
    depth: 0,
    select: {},
    req,
  })
  for (const e of res.errors) payload.logger.error({ id: e.id, msg: `purgeAgentActions: not deleted: ${e.message}` })
  if (res.docs.length) payload.logger.info(`purgeAgentActions: ${res.docs.length} expired card(s) deleted`)
  return res.docs.length
}

export const purgeAgentActions: TaskConfig<'purgeAgentActions'> = {
  slug: 'purgeAgentActions',
  schedule: [{ cron: '45 3 * * *', queue: 'default' }],
  outputSchema: [{ name: 'deleted', type: 'number' }],
  handler: async ({ req }) => ({ output: { deleted: await runPurgeAgentActions(req.payload, SystemDateTimeProvider, req) } }),
}
