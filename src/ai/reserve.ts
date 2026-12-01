import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { sql } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import { Err, ErrorMetadata } from 'tsentials/errors'
import { Result, type VoidResult } from 'tsentials/result'
import { type DateTimeProvider, SystemDateTimeProvider } from 'tsentials/time'
import type { z } from 'zod'

import { alertKey, checkBudget, dueAlerts, monthStart } from './budget'
import { budgetAlertEmail } from './budget-email'
import { estimateRun, failureUsage, runStructured, type StructuredRun } from './run'

/** Where a paid call comes from; the per-user rate limit (AI_RATE_LIMIT) leaves out `job` rows. */
export type AiSource = 'button' | 'wizard' | 'agent' | 'job'
export type UsageMeta = {
  task: string
  source: AiSource
  docRef?: string
  userId?: number
  conversationId?: string
  /** The rate limit was already applied when the work was accepted (a wizard run, counted at POST /api/ai/runs). */
  rateChecked?: boolean
}

/** A reservation still open this long after it was made belongs to a process that died mid-call. */
export const RESERVATION_TTL_MS = 15 * 60_000

const db = (payload: Payload) => (payload.db as unknown as PostgresAdapter).drizzle
type Executor = Pick<ReturnType<typeof db>, 'execute'>

/** #269: per staff user, 10 AI requests (rows) in any 10 minutes, all endpoints together; job rows are not counted. */
export const AI_RATE_LIMIT = { limit: 10, windowMs: 10 * 60_000 }

/**
 * The user's non-job ai_usage rows of the last window, read from the DB (so restarts and replicas share it). When the
 * limit is reached, `retryAfterSec` says when the limit-th newest row leaves the window. Window and rows use one clock.
 * `pending` counts accepted requests that have no row yet (the user's queued/running wizard runs).
 */
export async function checkRateLimit(exec: Executor, userId: number, clock: DateTimeProvider, pending = 0): Promise<Result<void>> {
  const { windowMs } = AI_RATE_LIMIT
  const limit = AI_RATE_LIMIT.limit - pending
  if (limit <= 0) return Result.failure(Err.forbidden('AI.RateLimited', `user ${userId}: ${pending} runs pending`))
  const nowMs = clock.utcNowMs()
  // The limit-th newest row: while it is inside the window the user has `limit` requests in it.
  const res = await exec.execute(sql`
    SELECT "created_at" FROM "ai_usage"
    WHERE "user_id" = ${userId} AND "source" IS DISTINCT FROM 'job' AND "created_at" > ${new Date(nowMs - windowMs).toISOString()}
    ORDER BY "created_at" DESC OFFSET ${limit - 1} LIMIT 1`)
  const row = res.rows[0] as { created_at: string | Date } | undefined
  if (!row) return Result.success(undefined)
  const retryAfterSec = Math.max(1, Math.ceil((new Date(row.created_at).getTime() + windowMs - nowMs) / 1000))
  return Result.failure(Err.forbidden('AI.RateLimited', `user ${userId}: ${AI_RATE_LIMIT.limit} requests (${pending} pending) in ${windowMs / 60_000} min`, ErrorMetadata.fromRecord({ retryAfterSec })))
}

/**
 * A wizard run counts once against the rate limit, at its start: its queued/running runs have no ai_usage row yet, and
 * the job skips the check (rateChecked), so it never fails a run already accepted (ANALYSIS.md question 38b). Every
 * start (POST /api/ai/runs, the agent's draft tools) calls this after aiGate.
 * shortcut: two parallel starts can both pass (not under the reserve lock); fine for one editor's button presses.
 */
export async function checkWizardRunLimit(payload: Payload, userId: number, clock: DateTimeProvider = SystemDateTimeProvider): Promise<Result<void>> {
  const pending = await payload.count({ collection: 'ai-runs', where: { user: { equals: userId }, status: { in: ['queued', 'running'] } } })
  if (pending.totalDocs === 0) return Result.success(undefined)
  return checkRateLimit((payload.db as unknown as PostgresAdapter).drizzle, userId, clock, pending.totalDocs)
}

/** The signed-in staff user of a request, for the ai-usage row (only the users collection is related). */
export const usageUser = (req: PayloadRequest): number | undefined =>
  req.user?.collection === 'users' && typeof req.user.id === 'number' ? req.user.id : undefined

/** This month's spend (UTC), reserved and settled rows together, summed in SQL. */
export async function monthSpentUsd(payload: Payload, clock: DateTimeProvider): Promise<number> {
  const res = await db(payload).execute(sql`SELECT COALESCE(SUM("cost_usd"), 0) AS "spent" FROM "ai_usage" WHERE "created_at" >= ${monthStart(clock).toISOString()}`)
  return Number((res.rows[0] as { spent: string | number }).spent)
}

type Limits = {
  budgetUsd: number | null | undefined
  /** A monthly cap for this row's `source` inside the budget (only the agent has one, decision 89); null = no cap. */
  capUsd?: number | null
  clock: DateTimeProvider
}

/**
 * Run under the 'ai-budget' advisory lock: this month's spend (without row `excludeId`) plus `totalUsd` fits the budget
 * and, when `capUsd` is given, the spend of rows from the same source fits the cap.
 */
async function checkLimits(tx: Executor, a: Limits & { source: AiSource; totalUsd: number; excludeId?: number }): Promise<VoidResult> {
  const res = await tx.execute(sql`
    SELECT COALESCE(SUM("cost_usd"), 0) AS "spent", COALESCE(SUM("cost_usd") FILTER (WHERE "source" = ${a.source}), 0) AS "source_spent"
    FROM "ai_usage" WHERE "created_at" >= ${monthStart(a.clock).toISOString()} AND "id" <> ${a.excludeId ?? 0}`)
  const row = res.rows[0] as { spent: string | number; source_spent: string | number }
  const fits = checkBudget(Number(row.spent), a.budgetUsd, a.totalUsd)
  if (Result.isFailure(fits) || a.capUsd === undefined) return fits
  const cap = checkBudget(Number(row.source_spent), a.capUsd, a.totalUsd)
  if (!Result.isFailure(cap)) return cap
  // A used-up cap and a cap whose rest is too small for this step tell the user different things.
  const code = cap.errors[0]!.code === 'AI.BudgetExceeded' ? 'AI.AgentCapReached' : 'AI.AgentCapInsufficient'
  return Result.failure(Err.forbidden(code, cap.errors[0]!.description))
}

/**
 * #306: one agent message keeps one ai_usage row (the rate limit counts rows, decision 91: one per message). Before each
 * further step the row is set to the real cost of the finished steps plus the next step's worst case, under the same
 * lock and limits as reserveBudget (the rate limit is not checked again: the message was already counted).
 */
export async function extendReservation(payload: Payload, a: Limits & { id: number; source: AiSource; totalUsd: number }): Promise<VoidResult> {
  const now = a.clock.utcNow().toISOString()
  const run = await Result.tryAsync(
    () =>
      db(payload).transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('ai-budget'))`)
        const fits = await checkLimits(tx, { ...a, excludeId: a.id })
        if (Result.isFailure(fits)) return fits
        await tx.execute(sql`UPDATE "ai_usage" SET "cost_usd" = ${a.totalUsd}, "state" = 'reserved', "updated_at" = ${now} WHERE "id" = ${a.id}`)
        return Result.ok()
      }),
    (e) => Err.unexpected('AI.ReserveFailed', String((e as Error)?.message ?? e).slice(0, 300)),
  )
  return run.ok ? run.value : run
}

/**
 * #268: holds `estimateUsd` of the monthly budget for one call. Its own short transaction on the base connection (never
 * the request's, so it commits on its own): an advisory lock serialises the read of this month's sum and the insert of
 * the `reserved` row, and is released at commit, before the model is called. Parallel calls can therefore never
 * reserve more than the budget. Everything inside goes through `tx`: a second pool connection there could deadlock.
 */
export async function reserveBudget(
  payload: Payload,
  a: UsageMeta & Limits & { estimateUsd: number },
): Promise<Result<{ id: number }>> {
  const now = a.clock.utcNow().toISOString()
  const run = await Result.tryAsync(
    () =>
      db(payload).transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('ai-budget'))`)
        // The same lock serialises the user's count and insert: parallel presses cannot pass the limit together.
        if (a.source !== 'job' && !a.rateChecked && a.userId !== undefined) {
          const limited = await checkRateLimit(tx, a.userId, a.clock)
          if (Result.isFailure(limited)) return limited
        }
        const fits = await checkLimits(tx, { ...a, totalUsd: a.estimateUsd })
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
export async function alertSafely(payload: Payload, budgetUsd: number | null | undefined, clock: DateTimeProvider, refused = false) {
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
