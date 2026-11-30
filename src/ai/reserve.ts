import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { sql } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'
import { type DateTimeProvider, SystemDateTimeProvider } from 'tsentials/time'
import type { z } from 'zod'

import { alertKey, checkBudget, dueAlerts, monthStart } from './budget'
import { budgetAlertEmail } from './budget-email'
import { estimateRun, failureUsage, runStructured, type StructuredRun } from './run'

/** Where a paid call comes from; the per-user rate limit (#269) leaves out `job` rows. */
export type AiSource = 'button' | 'wizard' | 'agent' | 'job'
export type UsageMeta = { task: string; source: AiSource; docRef?: string; userId?: number; conversationId?: string }

/** A reservation still open this long after it was made belongs to a process that died mid-call. */
export const RESERVATION_TTL_MS = 15 * 60_000

const db = (payload: Payload) => (payload.db as unknown as PostgresAdapter).drizzle

/** The signed-in staff user of a request, for the ai-usage row (only the users collection is related). */
export const usageUser = (req: PayloadRequest): number | undefined =>
  req.user?.collection === 'users' && typeof req.user.id === 'number' ? req.user.id : undefined

/** This month's spend (UTC), reserved and settled rows together, summed in SQL. */
export async function monthSpentUsd(payload: Payload, clock: DateTimeProvider): Promise<number> {
  const res = await db(payload).execute(sql`SELECT COALESCE(SUM("cost_usd"), 0) AS "spent" FROM "ai_usage" WHERE "created_at" >= ${monthStart(clock).toISOString()}`)
  return Number((res.rows[0] as { spent: string | number }).spent)
}

/**
 * #268: holds `estimateUsd` of the monthly budget for one call. Its own short transaction on the base connection (never
 * the request's, so it commits on its own): an advisory lock serialises the read of this month's sum and the insert of
 * the `reserved` row, and is released at commit, before the model is called. Parallel calls can therefore never
 * reserve more than the budget. Everything inside goes through `tx`: a second pool connection there could deadlock.
 */
export async function reserveBudget(
  payload: Payload,
  a: UsageMeta & { estimateUsd: number; budgetUsd: number | null | undefined; clock: DateTimeProvider },
): Promise<Result<{ id: number }>> {
  const now = a.clock.utcNow().toISOString()
  const run = await Result.tryAsync(
    () =>
      db(payload).transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('ai-budget'))`)
        const sum = await tx.execute(sql`SELECT COALESCE(SUM("cost_usd"), 0) AS "spent" FROM "ai_usage" WHERE "created_at" >= ${monthStart(a.clock).toISOString()}`)
        const fits = checkBudget(Number((sum.rows[0] as { spent: string | number }).spent), a.budgetUsd, a.estimateUsd)
        if (Result.isFailure(fits)) return fits
        const row = await tx.execute(sql`
          INSERT INTO "ai_usage" ("task", "cost_usd", "state", "source", "user_id", "doc_ref", "conversation_id", "created_at", "updated_at")
          VALUES (${a.task}, ${a.estimateUsd}, 'reserved', ${a.source}, ${a.userId ?? null}, ${a.docRef ?? null}, ${a.conversationId ?? null}, ${now}, ${now})
          RETURNING "id"`)
        return Result.success({ id: Number((row.rows[0] as { id: number }).id) })
      }),
    (e) => Err.unexpected('AI.ReserveFailed', String((e as Error)?.message ?? e).slice(0, 300)),
  )
  return run.ok ? run.value : run
}

/** Replaces a reservation with what the call really cost; the difference to the estimate is logged (and returned). */
export async function settleUsage(
  payload: Payload,
  id: number,
  estimateUsd: number,
  s: { ok: boolean; costUsd: number; model?: string; inputTokens?: number; outputTokens?: number; error?: string },
): Promise<{ diffUsd: number }> {
  // No req: a job's transaction that rolls back later must not take the settled cost with it.
  await payload.update({ collection: 'ai-usage', id, depth: 0, data: { ...s, state: 'settled' } })
  const diffUsd = s.costUsd - estimateUsd
  // Vision/image tokens can exceed the estimate; the reservation still held, so it is only logged.
  payload.logger[diffUsd > 0 ? 'warn' : 'info']({ usageId: id, estimateUsd, costUsd: s.costUsd, diffUsd }, 'ai budget: settled')
  return { diffUsd }
}

/**
 * Every paid model call goes through here: reserve the run's worst case (estimateRun), call the model chain, settle at
 * the real cost. No reservation, no call: a budget that cannot cover it fails with AI.BudgetExceeded/BudgetInsufficient.
 */
export async function budgetedRun<S extends z.ZodType>(
  payload: Payload,
  meta: UsageMeta & { budgetUsd: number | null | undefined; clock?: DateTimeProvider },
  args: Parameters<typeof runStructured<S>>[0],
): Promise<Result<StructuredRun<z.infer<S>>>> {
  const estimateUsd = estimateRun(args)
  const { budgetUsd, clock = SystemDateTimeProvider, ...usage } = meta
  const reserved = await reserveBudget(payload, { ...usage, estimateUsd, budgetUsd, clock })
  if (!reserved.ok) {
    if (reserved.errors[0]?.code.startsWith('AI.Budget')) await alertSafely(payload, budgetUsd, clock, true)
    return reserved
  }
  const run = await runStructured(args)
  const settled = await Result.tryAsync(() =>
    settleUsage(
      payload,
      reserved.value.id,
      estimateUsd,
      run.ok
        ? { ok: true, costUsd: run.value.costUsd, model: run.value.model, inputTokens: run.value.inputTokens, outputTokens: run.value.outputTokens }
        : { ok: false, costUsd: failureUsage(run.errors).costUsd, error: run.errors[0]!.description },
    ),
  )
  // The call is paid for: a failed settle must not lose its output. The row stays counted at its estimate until the TTL sweep.
  if (!settled.ok) payload.logger.error({ usageId: reserved.value.id, err: settled.errors[0]?.description }, 'ai budget: settle failed')
  await alertSafely(payload, budgetUsd, clock)
  return run
}

/**
 * #271: e-mails the owner (LEADS_NOTIFY_EMAIL) when this month's spend reaches 80 % / 100 % of the budget, once per
 * month, threshold and budget. The send is claimed first with one conditional UPDATE on aiSettings.alertsSent, so parallel
 * calls send it once; a failed send gives the claim back. Without Resend or a recipient nothing is claimed (logged).
 */
export async function notifyBudget(payload: Payload, budgetUsd: number | null | undefined, clock: DateTimeProvider, refused = false): Promise<number> {
  const spentUsd = await monthSpentUsd(payload, clock)
  const due = dueAlerts(spentUsd, budgetUsd, refused)
  if (!due.length || budgetUsd == null) return 0
  const to = process.env.LEADS_NOTIFY_EMAIL
  if (!process.env.RESEND_API_KEY || !to) {
    payload.logger.warn({ due }, 'ai budget alert skipped: RESEND_API_KEY or LEADS_NOTIFY_EMAIL is not set')
    return 0
  }
  // The global's row exists only once it has been saved; the claim below needs it.
  if (!(await db(payload).execute(sql`SELECT 1 FROM "ai_settings" LIMIT 1`)).rows.length) await payload.updateGlobal({ slug: 'aiSettings', data: {} })
  let sent = 0
  for (const t of due) {
    const key = alertKey(clock, t, budgetUsd)
    const claim = await db(payload).execute(sql`
      UPDATE "ai_settings" SET "alerts_sent" = COALESCE("alerts_sent", '{}'::jsonb) || jsonb_build_object(${key}::text, ${clock.utcNow().toISOString()}::text)
      WHERE NOT (COALESCE("alerts_sent", '{}'::jsonb) ? ${key}::text) RETURNING "id"`)
    if (!claim.rows.length) continue
    const mail = await Result.tryAsync(
      () => payload.sendEmail({ to, ...budgetAlertEmail({ threshold: t, spentUsd, budgetUsd, at: clock.utcNow(), siteUrl: process.env.NEXT_PUBLIC_SITE_URL ?? '' }) }),
      (e) => Err.unexpected('AI.AlertSendFailed', String((e as Error)?.message ?? e).slice(0, 300)),
    )
    if (mail.ok) {
      sent++
      payload.logger.info({ key, spentUsd, budgetUsd }, 'ai budget alert sent')
    } else {
      await db(payload).execute(sql`UPDATE "ai_settings" SET "alerts_sent" = "alerts_sent" - ${key}::text`)
      payload.logger.error({ key, err: mail.errors[0]?.description }, 'ai budget alert failed')
    }
  }
  return sent
}

/** The alert never fails the AI call that triggered it. */
async function alertSafely(payload: Payload, budgetUsd: number | null | undefined, clock: DateTimeProvider, refused = false) {
  const r = await Result.tryAsync(() => notifyBudget(payload, budgetUsd, clock, refused))
  if (!r.ok) payload.logger.error({ err: r.errors[0]?.description }, 'ai budget alert check failed')
}

/**
 * Reservations older than RESERVATION_TTL_MS are closed at their estimate (onInit, with the stuck photo jobs). The
 * process died during a call that may have been billed: keeping the worst case counted means a crash never hands
 * that spend back to the budget. Returns how many were closed.
 */
export async function releaseStuckReservations(payload: Payload, clock: DateTimeProvider): Promise<number> {
  const before = new Date(clock.utcNowMs() - RESERVATION_TTL_MS).toISOString()
  const { docs } = await payload.update({
    collection: 'ai-usage',
    where: { state: { equals: 'reserved' }, createdAt: { less_than: before } },
    data: { state: 'settled', ok: false, error: 'Rezervasyon süresi doldu (süreç çağrı sırasında durdu); tahmini maliyet sayıldı.' },
    depth: 0,
  })
  return docs.length
}
