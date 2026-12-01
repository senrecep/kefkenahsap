import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { sql } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'
import type { DateTimeProvider } from 'tsentials/time'

import { usageUser } from '@/ai/reserve'
import { routing } from '@/i18n/routing'
import { homeHeroPhotoIds } from '@/lib/home/heroSwap'
import { publishDoc } from '@/lib/publish/publishDoc'

import { type AgentCall, type StoredAction, argsHash, checkConfirm, expiresAt, parseToolArgs } from './actions'

/** One row of the card: what the server found for an id, never the model's words. */
export type Target = { collection: string; id: number; title: string }
export type TargetResult = { id: number; ok: boolean; error?: string }

const db = (payload: Payload) => (payload.db as unknown as PostgresAdapter).drizzle
const readFailed = (payload: Payload, e: unknown) => {
  payload.logger.error({ err: e }, 'agent action open failed')
  return Err.unexpected('Agent.OpenFailed', 'Onay kartı açılamadı. Tekrar deneyin.')
}
const notSignedIn = () => Result.failure(Err.unauthorized('Auth.Required', 'Bu işlem için yönetim paneline giriş yapın.'))

/** The targets as the user sees them (their access): every id must be there, or the card does not open. */
async function readTargets(req: PayloadRequest, call: AgentCall): Promise<Result<Target[]>> {
  const { collection, ids } = call.args
  const restore = call.tool === 'restoreFromTrash'
  const titleKey = req.payload.collections[collection].config.admin.useAsTitle ?? 'id'
  const found = await Result.tryAsync(
    () =>
      req.payload.find({
    collection,
    where: { and: [{ id: { in: ids } }, ...(restore ? [{ deletedAt: { exists: true } }] : [])] },
    ...(restore ? { trash: true } : {}),
    ...(call.tool === 'publish' ? { draft: true, locale: call.args.locale } : { locale: routing.defaultLocale }),
    depth: 0,
    pagination: false,
        overrideAccess: false,
        req,
      }),
    (e) => readFailed(req.payload, e),
  )
  if (!found.ok) return found
  const byId = new Map(found.value.docs.map((d) => [d.id as number, String((d as unknown as Record<string, unknown>)[titleKey] ?? '')]))
  const missing = ids.filter((id) => !byId.has(id))
  if (missing.length) return Result.failure(Err.notFound('Agent.TargetNotFound', `Bulunamayan kayıt: ${missing.join(', ')}`))
  return Result.success(ids.map((id) => ({ collection, id, title: byId.get(id)! })))
}

/**
 * #305 (decision 79): what a card tool does instead of the work. Validates the args (at most 50 targets), reads the
 * target list with the user's access and writes a `pending` row valid for 10 minutes. Nothing else changes.
 */
export async function openAgentAction(a: {
  req: PayloadRequest
  tool: string
  args: unknown
  conversationId?: string
  usageId?: number
  clock: DateTimeProvider
}): Promise<Result<{ id: number; preview: Target[]; expiresAt: string }>> {
  const user = usageUser(a.req)
  if (user === undefined) return notSignedIn()
  const call = parseToolArgs(a.tool, a.args)
  if (!call.ok) return call
  const preview = await readTargets(a.req, call.value)
  if (!preview.ok) return preview
  const until = expiresAt(a.clock.utcNow()).toISOString()
  const row = await Result.tryAsync(
    () =>
      a.req.payload.create({
        collection: 'agent-actions',
        depth: 0,
        data: {
      status: 'pending',
      tool: call.value.tool,
      args: call.value.args,
      argsHash: argsHash(call.value.tool, call.value.args),
      preview: preview.value,
      user,
      conversationId: a.conversationId,
      usage: a.usageId,
          expiresAt: until,
        },
      }),
    (e) => readFailed(a.req.payload, e),
  )
  if (!row.ok) return row
  return Result.success({ id: row.value.id, preview: preview.value, expiresAt: until })
}

/** pending → `to`, only if still pending (and `extra` holds): one conditional UPDATE, so only one caller ever wins. */
async function leavePending(payload: Payload, id: number, to: string, now: Date, result: unknown, extra = sql``) {
  const res = await db(payload).execute(sql`
    UPDATE "agent_actions" SET "status" = ${to}, "result" = ${JSON.stringify(result)}::jsonb, "updated_at" = ${now.toISOString()}
    WHERE "id" = ${id} AND "status" = 'pending' ${extra} RETURNING "id"`)
  return res.rows.length === 1
}

/** Rules checked again at "Evet", on the current data: the homepage hero photo never goes to the trash (decisions 70/91). */
async function recheck(payload: Payload, call: AgentCall): Promise<Result<void>> {
  if (call.tool !== 'trashDocs') return Result.success(undefined)
  const heroes = await homeHeroPhotoIds(payload)
  if (!heroes.ok) return heroes
  return call.args.ids.some((id) => heroes.value.has(id))
    ? Result.failure(Err.conflict('Agent.HeroPhoto', 'Ana sayfa fotoğrafı çöpe atılamaz. Önce yeni ana sayfa fotoğrafı seçin.'))
    : Result.success(undefined)
}

/** The card shows Turkish only: our hooks' public 4xx messages (e.g. the hero guard), fixed texts for Payload's own. */
const targetError = (e: unknown) => {
  const err = e as { status?: number; message?: string; isPublic?: boolean }
  if (err?.status === 404) return 'Kayıt bulunamadı; silinmiş ya da çöpte olabilir.'
  if (err?.status === 403) return 'Bu işlem için yetkiniz yok.'
  return err?.isPublic && err.status && err.status < 500 && err.message ? err.message : 'İşlem tamamlanamadı.'
}

/** Runs the card with the user's own access; each target on its own, so one failure does not hide the others. */
async function run(req: PayloadRequest, call: AgentCall, now: Date): Promise<TargetResult[]> {
  if (call.tool === 'publish') req.locale = call.args.locale
  const out: TargetResult[] = []
  for (const id of call.args.ids) {
    const done =
      call.tool === 'publish'
        ? await publishDoc({ req, collection: call.args.collection, id })
        : // Media: Payload's own trash path (decision 96); its hooks (server time, hero guard) still run.
          await Result.tryAsync(
            () => {
              const trash = call.tool === 'trashDocs'
              return req.payload.update({ collection: 'media', id, trash: !trash, data: { deletedAt: trash ? now.toISOString() : null }, req, overrideAccess: false })
            },
            (e) => {
              req.payload.logger.warn({ err: e, tool: call.tool, id }, 'agent action target failed')
              return Err.failure('Agent.TargetFailed', targetError(e))
            },
          )
    out.push(done.ok ? { id, ok: true } : { id, ok: false, error: done.errors[0]!.description })
  }
  return out
}

/**
 * #305: "Evet" (POST /api/ai/agent/confirm), no model call. Owner, pending, expiry and args hash first (checkConfirm),
 * then the rules again on current data, then one atomic pending → executed claim (a replayed or parallel "Evet" loses
 * it, spike #304 §4 3d), then the work. The final status is `failed` when any target failed.
 */
export async function confirmAgentAction(a: { req: PayloadRequest; id: number; clock: DateTimeProvider }): Promise<Result<{ status: 'executed' | 'failed'; targets: TargetResult[] }>> {
  const { payload } = a.req
  const userId = usageUser(a.req)
  if (userId === undefined) return notSignedIn()
  const row = await payload.findByID({ collection: 'agent-actions', id: a.id, depth: 0, disableErrors: true })
  if (!row) return Result.failure(Err.notFound('Agent.NotFound', 'Onay kartı bulunamadı.'))
  const now = a.clock.utcNow()
  const checked = checkConfirm(row as StoredAction, { userId, now })
  if (!checked.ok) {
    const code = checked.errors[0]!.code
    if (code === 'Agent.Expired') await leavePending(payload, a.id, 'expired', now, { error: code })
    if (code === 'Agent.ArgsChanged') await leavePending(payload, a.id, 'rejected', now, { error: code })
    return checked
  }
  const rules = await recheck(payload, checked.value)
  if (!rules.ok) {
    // Only a broken rule closes the card; a failed read (e.g. Hero.ReadFailed) leaves it pending so a retry can work.
    if (rules.errors[0]!.type === 'Conflict') await leavePending(payload, a.id, 'rejected', now, { error: rules.errors[0]!.code })
    return rules
  }
  const claimed = await leavePending(payload, a.id, 'executed', now, null, sql`AND "user_id" = ${userId} AND "expires_at" > ${now.toISOString()}`)
  if (!claimed) return Result.failure(Err.conflict('Agent.NotPending', 'Bu işlem zaten sonuçlandı.'))
  const targets = await run(a.req, checked.value, now)
  const status = targets.every((t) => t.ok) ? 'executed' : 'failed'
  // No req: the outcome is recorded even if the request's own transaction rolls back.
  await payload.update({ collection: 'agent-actions', id: a.id, depth: 0, data: { status, result: { targets } } })
  return Result.success({ status, targets })
}
