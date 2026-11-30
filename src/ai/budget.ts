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
