import type { UIMessage } from 'ai'
import type { Payload, Where } from 'payload'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'

// shortcut: a long chat keeps only its last 200 messages in Geçmiş; raise it if people scroll back further.
export const MAX_SAVED_MESSAGES = 200
const TITLE_CHARS = 80

/** "Geçmiş" lists a chat by its first message, cut to one line. */
export function conversationTitle(messages: UIMessage[]): string {
  const first = messages.find((m) => m.role === 'user')
  const text = (first?.parts ?? [])
    .map((p) => (p.type === 'text' ? p.text : ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return 'Sohbet'
  return text.length > TITLE_CHARS ? `${text.slice(0, TITLE_CHARS - 1)}…` : text
}

/**
 * #384: saves a chat when an answer ends (create or update), always looked up by chat id **and** user. Only the
 * server writes these rows; the person's own messages come from their own browser and are shown only to them.
 */
export function saveConversation(payload: Payload, a: { userId: number; conversationId: string; messages: UIMessage[] }): Promise<Result<{ id: number }>> {
  return Result.tryAsync(
    async () => {
      const where: Where = { and: [{ conversationId: { equals: a.conversationId } }, { user: { equals: a.userId } }] }
      const found = await payload.find({ collection: 'agent-conversations', where, limit: 1, depth: 0, select: { title: true } })
      const messages = a.messages.slice(-MAX_SAVED_MESSAGES) as never
      const row = found.docs[0]
      if (row) return { id: (await payload.update({ collection: 'agent-conversations', id: row.id, depth: 0, data: { messages }, select: {} })).id }
      const created = await payload.create({
        collection: 'agent-conversations',
        depth: 0,
        data: { user: a.userId, conversationId: a.conversationId, title: conversationTitle(a.messages), messages },
        select: {},
      })
      return { id: created.id }
    },
    (e) => Err.unexpected('Agent.ChatSaveFailed', String((e as Error)?.message ?? e).slice(0, 300)),
  )
}
