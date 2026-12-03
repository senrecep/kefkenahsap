import type { Payload, PayloadRequest, TaskConfig } from 'payload'
import { SystemDateTimeProvider, type DateTimeProvider } from 'tsentials/time'

import { conversationPurgeCutoff } from '@/lib/agent/conversations'

/**
 * #384 (owner 2026-12-03): deletes Asistan chats whose last message is more than 12 months old. Every save bumps
 * updatedAt, so it is the last message's time. Chats of deleted users (user emptied) go the same way.
 */
export async function runPurgeAgentConversations(payload: Payload, clock: DateTimeProvider, req?: PayloadRequest): Promise<number> {
  const res = await payload.delete({
    collection: 'agent-conversations',
    where: { updatedAt: { less_than: conversationPurgeCutoff(clock) } },
    depth: 0,
    select: {},
    req,
  })
  for (const e of res.errors) payload.logger.error({ id: e.id, msg: `purgeAgentConversations: not deleted: ${e.message}` })
  if (res.docs.length) payload.logger.info(`purgeAgentConversations: ${res.docs.length} old chat(s) deleted`)
  return res.docs.length
}

export const purgeAgentConversations: TaskConfig<'purgeAgentConversations'> = {
  slug: 'purgeAgentConversations',
  schedule: [{ cron: '50 3 * * *', queue: 'default' }],
  outputSchema: [{ name: 'deleted', type: 'number' }],
  handler: async ({ req }) => ({ output: { deleted: await runPurgeAgentConversations(req.payload, SystemDateTimeProvider, req) } }),
}
