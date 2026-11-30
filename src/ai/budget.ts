import { Err } from 'tsentials/errors'
import { Result, type VoidResult } from 'tsentials/result'
import type { DateTimeProvider } from 'tsentials/time'

export function monthStart(clock: DateTimeProvider): Date {
  const n = clock.utcNow()
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), 1))
}

/**
 * Monthly AI spend cap (aiSettings.monthlyBudgetUsd); empty = no cap. `estimateUsd` is the worst case of the call about
 * to be made: it must fit what is left (reserveBudget runs this under a lock, so parallel calls cannot overshoot).
 */
export function checkBudget(spentUsd: number, budgetUsd: number | null | undefined, estimateUsd = 0): VoidResult {
  if (budgetUsd == null) return Result.ok()
  if (spentUsd >= budgetUsd) return Result.failure(Err.forbidden('AI.BudgetExceeded', `Aylık AI bütçesi doldu (${spentUsd.toFixed(2)}/${budgetUsd} $)`))
  return spentUsd + estimateUsd <= budgetUsd
    ? Result.ok()
    : Result.failure(Err.forbidden('AI.BudgetInsufficient', `estimate ${estimateUsd.toFixed(4)} > remaining ${(budgetUsd - spentUsd).toFixed(4)}`))
}

export type AlertThreshold = 80 | 100

/**
 * #271: owner e-mails due at this spend. 100 is also due when a call was refused for the budget past 80 %: reservations
 * never pass the cap and settle usually lands under the estimate, so spend rarely reaches exactly 100 % on its own. A
 * refusal below 80 % is one oversized call (a long translation), not a full budget.
 */
export function dueAlerts(spentUsd: number, budgetUsd: number | null | undefined, refused = false): AlertThreshold[] {
  if (budgetUsd == null || spentUsd < budgetUsd * 0.8) return []
  return refused || spentUsd >= budgetUsd ? [80, 100] : [80]
}

/** Send-record key: one e-mail per UTC month and threshold. */
export const alertKey = (clock: DateTimeProvider, t: AlertThreshold) => `${monthStart(clock).toISOString().slice(0, 7)}:${t}`
