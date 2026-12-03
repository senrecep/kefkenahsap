import type { UIMessage } from 'ai'
import type { Payload, Where } from 'payload'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'
import type { DateTimeProvider } from 'tsentials/time'

import { MAX_MESSAGE_CHARS } from '@/ai/agent/limits'

// shortcut: a long chat keeps only its last 200 messages in Geçmiş; raise it if people scroll back further.
export const MAX_SAVED_MESSAGES = 200
const TITLE_CHARS = 80

/** Owner 2026-12-03: a chat whose last message (updatedAt) is older than this ISO time is deleted (12 calendar months). */
export function conversationPurgeCutoff(clock: DateTimeProvider): string {
  const d = new Date(clock.utcNowMs()) // a copy: the clock's own Date is not ours to change
  d.setUTCFullYear(d.getUTCFullYear() - 1)
  return d.toISOString()
}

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
 * #384: the saved chat after an answer: the stored row (server-written), the user's new message as text only, and the
 * server's reply. The client's copy of the history is never saved, so it cannot plant tool results or bloat the row.
 * A user message the row already has (sent again) drops what followed it. The last message of a request is always the
 * user's (parseAgentBody), so a reply never continues a stored one.
 */
export function nextHistory(stored: UIMessage[], userMessage: UIMessage, response: UIMessage): UIMessage[] {
  const again = stored.findIndex((m) => m.id === userMessage.id)
  const base = again === -1 ? stored : stored.slice(0, again)
  // Rebuilt from the unparsed request body: string text only, cut to the limit; a client id only if short.
  const text = userMessage.parts.map((p) => (p.type === 'text' && typeof p.text === 'string' ? p.text : '')).join('').slice(0, MAX_MESSAGE_CHARS)
  const id = typeof userMessage.id === 'string' && /^[\w-]{1,64}$/.test(userMessage.id) ? userMessage.id : crypto.randomUUID()
  const clean: UIMessage = { id, role: 'user', parts: [{ type: 'text', text }] }
  return [...base, clean, response].slice(-MAX_SAVED_MESSAGES)
}

/**
 * #384: saves a chat when an answer ends (create or update), always looked up by chat id **and** user; (user, chat id)
 * is unique, so two answers ending together for a new chat make one row (the loser of the create updates it).
 * shortcut: read-modify-write, so two tabs answering at the same moment can drop one turn; owner-only history, fine.
 */
export function saveConversation(payload: Payload, a: { userId: number; conversationId: string; userMessage: UIMessage; response: UIMessage }): Promise<Result<{ id: number }>> {
  const where: Where = { and: [{ conversationId: { equals: a.conversationId } }, { user: { equals: a.userId } }] }
  const find = async () => (await payload.find({ collection: 'agent-conversations', where, limit: 1, depth: 0, select: { messages: true } })).docs[0]
  const update = async (row: { id: number; messages: unknown }) => {
    const messages = nextHistory((row.messages ?? []) as UIMessage[], a.userMessage, a.response) as never
    return { id: (await payload.update({ collection: 'agent-conversations', id: row.id, depth: 0, data: { messages }, select: {} })).id }
  }
  return Result.tryAsync(
    async () => {
      const row = await find()
      if (row) return update(row)
      try {
        const messages = nextHistory([], a.userMessage, a.response) as never
        const data = { user: a.userId, conversationId: a.conversationId, title: conversationTitle([a.userMessage]), messages }
        return { id: (await payload.create({ collection: 'agent-conversations', depth: 0, data, select: {} })).id }
      } catch (e) {
        // Lost the race to create this chat's row (unique user + chat id): add to the winner's row.
        const won = await find()
        if (!won) throw e
        return update(won)
      }
    },
    (e) => Err.unexpected('Agent.ChatSaveFailed', String((e as Error)?.message ?? e).slice(0, 300)),
  )
}
