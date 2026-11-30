import { createHash } from 'node:crypto'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'
import { z } from 'zod'

import { routing } from '@/i18n/routing'
import { idOf } from '@/lib/media/taxonomy'
import { PUBLISH_COLLECTIONS } from '@/lib/publish/publishDoc'

/** Decision 79 / #305: a card waits this long for "Evet". */
export const ACTION_TTL_MS = 10 * 60_000
/** Decision 89: at most 50 targets in one command. */
export const MAX_TARGETS = 50

export const ACTION_STATUSES = ['pending', 'executed', 'rejected', 'failed', 'expired'] as const

const ids = z
  .array(z.number().int().positive())
  .min(1)
  .transform((a) => [...new Set(a)])
  .pipe(z.array(z.number()).max(MAX_TARGETS))

/**
 * The card tools the confirm endpoint can run, with their only accepted args. Trash and restore exist only for media
 * today (the one collection with `trash: true`, decision 96); the drafted collections join with their trash seam (#283).
 */
const TOOL_ARGS = {
  trashDocs: z.strictObject({ collection: z.literal('media'), ids }),
  restoreFromTrash: z.strictObject({ collection: z.literal('media'), ids }),
  // The language is fixed when the card opens and is part of the hash: "Evet" publishes exactly that one (PLAN §15.3).
  publish: z.strictObject({ collection: z.enum(PUBLISH_COLLECTIONS), ids, locale: z.enum(routing.locales) }),
}
export type AgentTool = keyof typeof TOOL_ARGS
export type AgentCall = { [T in AgentTool]: { tool: T; args: z.output<(typeof TOOL_ARGS)[T]> } }[AgentTool]

export function parseToolArgs(tool: string, args: unknown): Result<AgentCall> {
  if (!Object.hasOwn(TOOL_ARGS, tool)) return Result.failure(Err.validation('Agent.BadArgs', `unknown tool ${tool}`))
  const r = TOOL_ARGS[tool as AgentTool].safeParse(args)
  if (r.success) return Result.success({ tool, args: r.data } as AgentCall)
  const tooMany = r.error.issues.some((i) => i.code === 'too_big' && i.path[0] === 'ids')
  return Result.failure(
    tooMany
      ? Err.validation('Agent.TooManyTargets', `Tek seferde en çok ${MAX_TARGETS} kayıt seçilebilir.`)
      : Err.validation('Agent.BadArgs', r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')),
  )
}

const canonical = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(canonical)
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])]))
      : v

/** sha256 of `{ args, tool }` with sorted keys: the stored args come back from jsonb in another key order. */
export const argsHash = (tool: string, args: unknown) => createHash('sha256').update(JSON.stringify(canonical({ args, tool }))).digest('hex')

export const expiresAt = (now: Date) => new Date(now.getTime() + ACTION_TTL_MS)

export type StoredAction = { user: unknown; status: string; tool: string; args: unknown; argsHash: string; expiresAt: string }

/**
 * The checks "Evet" runs before anything else, in this order: only the user the card was opened for (and nothing else is
 * said to anyone else), still pending, not expired, args unchanged since the card was shown.
 */
export function checkConfirm(action: StoredAction, a: { userId: number; now: Date }): Result<AgentCall> {
  if (idOf(action.user) !== a.userId) return Result.failure(Err.forbidden('Agent.NotYours', 'Bu onay kartı size ait değil.'))
  if (action.status !== 'pending') return Result.failure(Err.conflict('Agent.NotPending', 'Bu işlem zaten sonuçlandı.'))
  if (a.now.getTime() >= new Date(action.expiresAt).getTime()) return Result.failure(Err.conflict('Agent.Expired', 'Onayın süresi doldu. Tekrar sorun.'))
  const changed = Err.conflict('Agent.ArgsChanged', 'İşlem kartı değişmiş; hiçbir şey yapılmadı. Tekrar sorun.')
  if (argsHash(action.tool, action.args) !== action.argsHash) return Result.failure(changed)
  const call = parseToolArgs(action.tool, action.args)
  return call.ok ? call : Result.failure(changed)
}
