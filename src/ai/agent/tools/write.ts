import type { PayloadRequest } from 'payload'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'
import { SystemDateTimeProvider } from 'tsentials/time'

import { recordAgentWrite } from '@/lib/agent/confirm'
import { canUndo } from '@/lib/agent/undoable'

import { toolResult } from '../result'
import type { CardContext } from './cards'

const isRefusal = (v: unknown) => Boolean(v && typeof v === 'object' && 'hata' in v)

/**
 * Runs a draft tool (#308) and wraps its value like readTool: a failure is logged and the model gets a fixed Turkish
 * note, never exception text. #311: every call, refused or not, leaves an audit row (agent-actions). A failed audit
 * write is logged and does not undo the draft.
 */
export async function writeTool(req: PayloadRequest, ctx: CardContext, name: string, args: unknown, write: () => Promise<unknown>): Promise<string> {
  const r = await Result.tryAsync(write, (e) => Err.unexpected('Agent.ToolFailed', String((e as Error)?.message ?? e).slice(0, 300)))
  if (!r.ok) req.payload.logger.error({ tool: name, err: r.errors[0]?.description }, 'agent tool failed')
  const value = r.ok ? r.value : { hata: 'Bu iş şu an yapılamadı.' }
  const status = !r.ok ? 'failed' : isRefusal(value) ? 'rejected' : 'executed'
  const audit = await recordAgentWrite({ req, tool: name, args, status, result: value, conversationId: ctx.conversationId, usageId: ctx.usageId, clock: SystemDateTimeProvider })
  if (!audit.ok) req.payload.logger.error({ tool: name, err: audit.errors[0]?.description }, 'agent audit row not written')
  // #384: a done draft names its audit row, so the chat can offer "Geri al" (POST /api/ai/agent/undo).
  return toolResult(status === 'executed' && audit.ok && canUndo(name) && value && typeof value === 'object' ? { ...value, islem: audit.value.id } : value)
}
