import type { ModelMessage } from 'ai'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'
import { z } from 'zod'

import { MAX_HISTORY, MAX_MESSAGE_CHARS } from './limits'

export { MAX_HISTORY, MAX_MESSAGE_CHARS }

const Body = z.object({
  id: z.unknown().optional(),
  messages: z
    .array(z.object({ role: z.string(), parts: z.array(z.object({ type: z.string(), text: z.unknown().optional() })).max(200) }))
    .min(1)
    .max(500),
})

export type AgentInput = { conversationId?: string; messages: ModelMessage[] }

/**
 * The useChat body (`{ id, messages }`) as the model's history: user and assistant **text** only, the last MAX_HISTORY
 * messages (#306). Tool calls, tool results, approvals, files and client "system" messages are dropped, so a client
 * cannot forge what a tool returned or what the server said; tools see only what the server runs in this request.
 */
export function parseAgentBody(body: unknown): Result<AgentInput> {
  const parsed = Body.safeParse(body)
  if (!parsed.success) return Result.failure(Err.validation('Agent.BadRequest', 'body is not { messages: UIMessage[] }'))
  const texts = parsed.data.messages.map((m) => ({
    role: m.role,
    content: m.parts.map((p) => (p.type === 'text' && typeof p.text === 'string' ? p.text : '')).join('').trim(),
  }))
  const last = texts.at(-1)!
  if (last.role !== 'user' || !last.content) return Result.failure(Err.validation('Agent.BadRequest', 'last message is not a user text'))
  if (last.content.length > MAX_MESSAGE_CHARS) return Result.failure(Err.validation('Agent.MessageTooLong', `> ${MAX_MESSAGE_CHARS} chars`))
  const messages = texts.flatMap((m): ModelMessage[] =>
    (m.role === 'user' || m.role === 'assistant') && m.content ? [{ role: m.role, content: m.content.slice(0, MAX_MESSAGE_CHARS) }] : [],
  )
  const id = parsed.data.id
  return Result.success({
    conversationId: typeof id === 'string' && /^[\w-]{1,64}$/.test(id) ? id : undefined,
    messages: messages.slice(-MAX_HISTORY),
  })
}
