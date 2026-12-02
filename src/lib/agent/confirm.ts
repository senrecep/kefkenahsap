import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { sql } from '@payloadcms/db-postgres'
import { commitTransaction, initTransaction, killTransaction, type CollectionSlug, type Payload, type PayloadRequest } from 'payload'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'
import type { DateTimeProvider } from 'tsentials/time'

import { roleOf } from '@/access'
import { writeRule } from '@/ai/agent/allowlist'
import { usageUser } from '@/ai/reserve'
import { TRASH_WARNINGS } from '@/endpoints/trash'
import { routing } from '@/i18n/routing'
import { homeHeroPhotoIds } from '@/lib/home/heroSwap'
import { checkApprovable } from '@/lib/media/bulk'
import { findSimilarTag, tagSaveFailure } from '@/lib/media/tagCreate'
import { findOrCreateTag } from '@/lib/media/tagQuick'
import { idOf } from '@/lib/media/taxonomy'
import { loadWhereUsedMany, type MediaUse } from '@/lib/media/whereUsed'
import { publishDoc, type PublishCollection } from '@/lib/publish/publishDoc'
import { moveToTrash } from '@/lib/trash/move'
import { restoreFromTrash } from '@/lib/trash/restore'

import { type AgentCall, type StoredAction, argsHash, checkConfirm, expiresAt, parseToolArgs } from './actions'
import { draftRefCall, undoCall } from './undo'

/**
 * One row of the card: what the server found for an id, never the model's words. #309: `uses` = where a photo going
 * to the trash is shown (#278), `warnings` = what the trash confirmation says for a category or page, `goesLive` = a
 * restore puts it back on the site (decision 88: restoring is in effect publishing). #310: `thumb` = a photo's CDN thumbnail for the chat card.
 */
export type Target = { collection: string; id: number; title: string; thumb?: string; uses?: MediaUse[]; warnings?: string[]; goesLive?: boolean }
/** Server-read names the card shows next to the targets (#309): the category or tags a photo card writes. */
export type CardDetails = { category?: { id: number; title: string }; tags?: { id: number; title: string }[] }
/** #384: `wasDraft` = a publish target was not live before "Evet", so "Geri al" may unpublish it (undoIds). */
export type TargetResult = { id: number; ok: boolean; error?: string; wasDraft?: true }

const db = (payload: Payload) => (payload.db as unknown as PostgresAdapter).drizzle
const readFailed = (payload: Payload, e: unknown) => {
  payload.logger.error({ err: e }, 'agent action open failed')
  return Err.unexpected('Agent.OpenFailed', 'Onay kartı açılamadı. Tekrar deneyin.')
}
const notSignedIn = () => Result.failure(Err.unauthorized('Auth.Required', 'Bu işlem için yönetim paneline giriş yapın.'))

/** The collection a card's ids belong to: the photo tools have none in their args. */
const targetCollection = (call: Exclude<AgentCall, { tool: 'createTag' }>): CollectionSlug => ('collection' in call.args ? call.args.collection : 'media')
const isDrafted = (collection: string): collection is PublishCollection => writeRule(collection) === 'draft'
const titleOf = (doc: unknown, key: string) => String((doc as Record<string, unknown>)[key] ?? '')

/** The category or tags a photo card links, as the user sees them (trashed ones are not found); at open and again at "Evet". */
async function readLinked(req: PayloadRequest, call: AgentCall): Promise<Result<CardDetails>> {
  const { payload } = req
  const locale = routing.defaultLocale
  if (call.tool === 'setCategory') {
    const cat = await payload.findByID({ collection: 'categories', id: call.args.category, locale, draft: true, depth: 0, disableErrors: true, overrideAccess: false, req })
    if (!cat) return Result.failure(Err.notFound('Agent.TargetNotFound', `Kategori bulunamadı: ${call.args.category}`))
    return Result.success({ category: { id: cat.id, title: cat.name ?? '' } })
  }
  if (call.tool === 'addTags') {
    const tags = await payload.find({ collection: 'tags', where: { id: { in: call.args.tags } }, locale, depth: 0, pagination: false, overrideAccess: false, req })
    const lost = call.args.tags.filter((id) => !tags.docs.some((t) => t.id === id))
    if (lost.length) return Result.failure(Err.notFound('Agent.TargetNotFound', `Bulunamayan etiket: ${lost.join(', ')}`))
    return Result.success({ tags: call.args.tags.map((id) => ({ id, title: tags.docs.find((t) => t.id === id)!.name ?? '' })) })
  }
  return Result.success({})
}

/** The targets as the user sees them (their access): every id must be there, or the card does not open. */
async function readTargets(req: PayloadRequest, call: AgentCall): Promise<Result<{ targets: Target[]; details: CardDetails }>> {
  const { payload } = req
  const tr = routing.defaultLocale
  const as = { depth: 0, pagination: false, overrideAccess: false, req } as const
  return Result.tryAsync(
    async (): Promise<Result<{ targets: Target[]; details: CardDetails }>> => {
      if (call.tool === 'createTag') {
        // The same rule as "+ Oluştur" (#300): an existing tag with that slug is added, not made twice.
        const tags = await payload.find({ collection: 'tags', locale: tr, select: { name: true, slug: true, axis: true }, ...as })
        const similar = findSimilarTag(call.args.name, tags.docs.map((t) => ({ id: t.id, axis: t.axis, slug: t.slug ?? '', name: t.name })))
        if (similar.hasValue)
          return Result.failure(Err.conflict('Agent.TagExists', `“${similar.value.name}” etiketi zaten var (#${similar.value.id}). Fotoğrafa eklemek için addTags kullanın.`))
        return Result.success({ targets: [], details: {} })
      }
      // Decisions 72/86: an editor's publish of another language is refused at "Evet" (editorPublishesDefaultLocaleOnly), so no card.
      if (call.tool === 'publish' && call.args.locale !== tr && roleOf(req.user) === 'editor')
        return Result.failure(Err.forbidden('Agent.LocaleNotAllowed', 'Türkçe dışındaki dilleri yalnızca yönetici yayınlayabilir.'))
      const collection = targetCollection(call)
      const { ids } = call.args
      const restore = call.tool === 'restoreFromTrash'
      const titleKey = payload.collections[collection].config.admin.useAsTitle ?? 'id'
      const found = await payload.find({
        collection,
        where: { and: [{ id: { in: ids } }, ...(restore ? [{ deletedAt: { exists: true } }] : [])] },
        ...(restore ? { trash: true } : {}),
        ...(call.tool === 'publish' ? { draft: true, locale: call.args.locale } : { locale: tr }),
        ...as,
      })
      const byId = new Map(found.docs.map((d) => [d.id as number, d as unknown as Record<string, unknown>]))
      const missing = ids.filter((id) => !byId.has(id))
      if (missing.length) return Result.failure(Err.notFound('Agent.TargetNotFound', `Bulunamayan kayıt: ${missing.join(', ')}`))
      const targets: Target[] = ids.map((id) => {
        const thumb = collection === 'media' ? (byId.get(id)!.thumbnailURL as string | null | undefined) : undefined
        return { collection, id, title: titleOf(byId.get(id), titleKey), ...(thumb ? { thumb } : {}) }
      })

      if (restore)
        for (const t of targets) {
          const doc = byId.get(t.id)!
          t.goesLive = isDrafted(collection) ? doc._status === 'published' : collection === 'media' ? doc.status === 'approved' : true
        }
      if (call.tool === 'trashDocs' && collection === 'media') {
        const uses = await loadWhereUsedMany(payload, ids, { req })
        if (!uses.ok) return uses
        for (const t of targets) t.uses = uses.value.get(t.id) ?? []
      }
      const warn = call.tool === 'trashDocs' && isDrafted(collection) ? TRASH_WARNINGS[collection] : undefined
      if (warn) for (const t of targets) t.warnings = await warn(req, { id: t.id, slug: byId.get(t.id)!.slug as string | null })

      const details = await readLinked(req, call)
      if (!details.ok) return details
      return Result.success({ targets, details: details.value })
    },
    (e) => readFailed(payload, e),
  ).then((r) => (r.ok ? r.value : r))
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
}): Promise<Result<{ id: number; preview: Target[]; details: CardDetails; expiresAt: string }>> {
  const user = usageUser(a.req)
  if (user === undefined) return notSignedIn()
  const call = parseToolArgs(a.tool, a.args)
  if (!call.ok) return call
  const read = await readTargets(a.req, call.value)
  if (!read.ok) return read
  const { targets: preview, details } = read.value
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
      preview: { targets: preview, details },
      user,
      conversationId: a.conversationId,
      usage: a.usageId,
          expiresAt: until,
        },
      }),
    (e) => readFailed(a.req.payload, e),
  )
  if (!row.ok) return row
  return Result.success({ id: row.value.id, preview, details, expiresAt: until })
}

/**
 * #311: a draft tool (#308) opens no card, but its call is in the audit log too: one finished row (`executed`, or
 * `rejected` / `failed` with the note the model got). It is never pending, so "Evet" on it is refused (checkConfirm).
 */
export function recordAgentWrite(a: {
  req: PayloadRequest
  tool: string
  args: unknown
  status: 'executed' | 'rejected' | 'failed'
  result: unknown
  conversationId?: string
  usageId?: number
  clock: DateTimeProvider
}): Promise<Result<{ id: number }>> {
  return Result.tryAsync(
    () =>
      a.req.payload.create({
        collection: 'agent-actions',
        depth: 0,
        data: {
          status: a.status,
          tool: a.tool,
          args: a.args as never,
          argsHash: argsHash(a.tool, a.args),
          result: a.result as never,
          user: usageUser(a.req),
          conversationId: a.conversationId,
          usage: a.usageId,
          // placeholder: the field is required but a finished row never awaits confirmation (label/optional field → #310, needs a migration)
          expiresAt: a.clock.utcNow().toISOString(),
        },
        select: {},
      }),
    (e) => Err.unexpected('Agent.AuditFailed', String((e as Error)?.message ?? e).slice(0, 300)),
  )
}

/** pending → `to`, only if still pending (and `extra` holds): one conditional UPDATE, so only one caller ever wins. */
async function leavePending(payload: Payload, id: number, to: string, now: Date, result: unknown, extra = sql``) {
  const res = await db(payload).execute(sql`
    UPDATE "agent_actions" SET "status" = ${to}, "result" = ${JSON.stringify(result)}::jsonb, "updated_at" = ${now.toISOString()}
    WHERE "id" = ${id} AND "status" = 'pending' ${extra} RETURNING "id"`)
  return res.rows.length === 1
}

/**
 * Rules checked again at "Evet", on the current data: the homepage hero photo never goes to the trash (decisions 70/91);
 * the category or tags a photo card links must still be there (not trashed since the card opened).
 */
async function recheck(req: PayloadRequest, call: AgentCall): Promise<Result<void>> {
  const linked = await readLinked(req, call)
  if (!linked.ok) return linked
  if (call.tool !== 'trashDocs' || call.args.collection !== 'media') return Result.success(undefined)
  const heroes = await homeHeroPhotoIds(req.payload)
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

const SEAM_ERRORS: Record<string, string> = { 'Trash.NotFound': 'Kayıt bulunamadı; silinmiş olabilir.' }

/** One target's work, with the user's own access. Payload errors become a Turkish line (targetError). */
async function runTarget(req: PayloadRequest, call: Exclude<AgentCall, { tool: 'createTag' }>, id: number, now: Date): Promise<Result<unknown>> {
  const { payload } = req
  const locale = routing.defaultLocale
  const collection = targetCollection(call)
  if (call.tool === 'publish') {
    // #384: the live doc (not the latest draft) says whether it was offline before; unknown → treated as live (no undo).
    const before = await payload.findByID({ collection: call.args.collection as PublishCollection, id, depth: 0, draft: false, disableErrors: true, overrideAccess: false, req, select: { _status: true } }).catch(() => null)
    return publishDoc({ req, collection: call.args.collection as PublishCollection, id }).map(() => ({ wasDraft: before?._status === 'draft' }))
  }
  if ((call.tool === 'trashDocs' || call.tool === 'restoreFromTrash') && isDrafted(collection)) {
    // Decision 92: the column-only seam (the confirm endpoint has checked the role). Its errors are English: mapped here.
    const done = call.tool === 'trashDocs' ? await moveToTrash({ req, collection, id }) : await restoreFromTrash({ req, collection, id })
    if (!done.ok) return Result.failure(Err.failure('Agent.TargetFailed', SEAM_ERRORS[done.errors[0]!.code] ?? 'İşlem tamamlanamadı.'))
    return 'restored' in done.value && !done.value.restored ? Result.failure(Err.failure('Agent.TargetFailed', 'Çöp kutusunda değil.')) : done
  }
  return Result.tryAsync(
    async () => {
      const update = (data: Record<string, unknown>, extra: { trash?: boolean } = {}) =>
        payload.update({ collection, id, data, locale, depth: 0, overrideAccess: false, req, ...extra })
      switch (call.tool) {
        // Media, tags, references: Payload's own trash path (decision 96); its hooks (server time, hero guard) still run.
        case 'trashDocs':
          return update({ deletedAt: now.toISOString() })
        case 'restoreFromTrash':
          return update({ deletedAt: null }, { trash: true })
        // What Payload's Unpublish button sends.
        case 'unpublish':
          return update({ _status: 'draft' })
        case 'approveMedia': {
          const doc = await payload.findByID({ collection: 'media', id, locale, depth: 0, overrideAccess: false, req, select: { status: true, alt: true, aiSuggestion: true } })
          const ok = checkApprovable(doc, { onlyReady: false })
          if (!ok.ok) throw Object.assign(new Error(ok.errors[0]!.description), { status: 400, isPublic: true })
          return update({ status: 'approved' })
        }
        case 'setCategory':
          return update({ category: call.args.category })
        case 'addTags': {
          const doc = await payload.findByID({ collection: 'media', id, locale, depth: 0, overrideAccess: false, req, select: { tags: true } })
          const current = (doc.tags ?? []).map(idOf).filter((t) => t !== undefined)
          return update({ tags: [...new Set([...current, ...call.args.tags])] })
        }
        case 'updateMediaFields':
          return update(call.args.data)
      }
    },
    (e) => {
      payload.logger.warn({ err: e, tool: call.tool, id }, 'agent action target failed')
      return Err.failure('Agent.TargetFailed', targetError(e))
    },
  )
}

/** createTag (decision 76): #300's find-or-create in one transaction, so a half-made tag is never live. */
async function runCreateTag(req: PayloadRequest, call: Extract<AgentCall, { tool: 'createTag' }>): Promise<TargetResult> {
  const owns = await initTransaction(req)
  try {
    const { tag } = await findOrCreateTag(req, call.args)
    if (owns) await commitTransaction(req)
    return { id: tag.id, ok: true }
  } catch (e) {
    if (owns) await killTransaction(req)
    req.payload.logger.warn({ err: e, tool: call.tool }, 'agent action target failed')
    return { id: 0, ok: false, error: tagSaveFailure(e).message }
  }
}

/** Runs the card with the user's own access; each target on its own, so one failure does not hide the others. */
async function run(req: PayloadRequest, call: AgentCall, now: Date): Promise<TargetResult[]> {
  if (call.tool === 'createTag') return [await runCreateTag(req, call)]
  if (call.tool === 'publish') req.locale = call.args.locale
  const out: TargetResult[] = []
  for (const id of call.args.ids) {
    const done = await runTarget(req, call, id, now)
    out.push(done.ok ? { id, ok: true, ...((done.value as { wasDraft?: boolean } | undefined)?.wasDraft ? { wasDraft: true as const } : {}) } : { id, ok: false, error: done.errors[0]!.description })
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
  const rules = await recheck(a.req, checked.value)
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

/** #384: at most this many open (pending, unexpired) cards per user before "Geri al" opens another. */
export const MAX_OPEN_CARDS = 20

/**
 * #384 (decision 104): "Geri al" on a receipt. The reverse is built from the stored row (undoCall) and opened as a new
 * card through openAgentAction, so it is again only done on "Evet": same owner, 10 minutes, args hash, rules. No model call.
 */
export async function openUndo(a: { req: PayloadRequest; id: number; clock: DateTimeProvider }): Promise<Result<{ id: number; tool: string; args: unknown; targets: Target[]; details: CardDetails }>> {
  const { payload } = a.req
  const userId = usageUser(a.req)
  if (userId === undefined) return notSignedIn()
  const row = await payload.findByID({ collection: 'agent-actions', id: a.id, depth: 0, disableErrors: true })
  if (!row) return Result.failure(Err.notFound('Agent.NotFound', 'İşlem bulunamadı.'))
  let step = undoCall(row, userId)
  if (step.ok && step.value.kind === 'run') {
    const run = await payload.findByID({ collection: 'ai-runs', id: step.value.runId, depth: 0, disableErrors: true, select: { user: true, status: true, resultRef: true } })
    step = run && idOf(run.user) === userId ? draftRefCall(run) : Result.failure(Err.notFound('Agent.NotFound', 'Taslak bulunamadı.'))
  }
  if (!step.ok) return step
  // The undo endpoint has no AI gate (no model call), so repeated clicks are capped by the cards still open.
  const open = await payload.count({ collection: 'agent-actions', where: { and: [{ user: { equals: userId } }, { status: { equals: 'pending' } }, { expiresAt: { greater_than: a.clock.utcNow().toISOString() } }] } })
  if (open.totalDocs >= MAX_OPEN_CARDS) return Result.failure(Err.forbidden('Agent.TooManyOpen', 'Çok sayıda açık onay kartı var. Önce onları onaylayın ya da birkaç dakika bekleyin.'))
  if (step.value.kind !== 'call') return Result.failure(Err.unexpected('Agent.UndoFailed', 'run step not resolved'))
  const { tool, args } = step.value
  const opened = await openAgentAction({ req: a.req, tool, args, conversationId: row.conversationId ?? undefined, clock: a.clock })
  return opened.ok ? Result.success({ id: opened.value.id, tool, args, targets: opened.value.preview, details: opened.value.details }) : opened
}
