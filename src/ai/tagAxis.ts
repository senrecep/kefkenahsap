import type { Payload, PayloadRequest } from 'payload'
import { Result } from 'tsentials/result'

import type { Axis } from '@/lib/media/taxonomy'
import type { AiSetting } from '@/payload-types'
import { modelPrices } from './catalog'
import { aiModel, MAX_OUTPUT_TOKENS, resolveChain } from './models'
import { suggestTagAxisInput, SuggestTagAxisSchema, suggestTagAxisSystem } from './prompts/suggestTagAxis'
import { budgetedRun, usageUser } from './reserve'

/**
 * #383 (decision 102): the axis of a hand-typed new tag, suggested on the creation card. Nothing is written: the card
 * preselects it and the user can change it; only "Oluştur" saves. Budget, reservation and usage row as every AI call.
 * Source is 'button' in the project wizard too, like the card's tag-names call: 'wizard' rows are the wizard's own runs
 * (docRef ai-runs:<id>), and this is one editor-triggered call from the card wherever it sits.
 */
export async function suggestTagAxis(a: { payload: Payload; req: PayloadRequest; name: string; settings: AiSetting }): Promise<Result<{ axis: Axis; model: string }>> {
  const run = await budgetedRun(
    a.payload,
    { task: 'suggestTagAxis', source: 'button', docRef: 'tags:new', userId: usageUser(a.req), budgetUsd: a.settings.monthlyBudgetUsd },
    {
      chain: resolveChain('suggestTagAxis', { suggestTagAxis: a.settings.suggestTagAxis }, process.env),
      getModel: aiModel('suggestTagAxis'),
      maxOutputTokens: MAX_OUTPUT_TOKENS.suggestTagAxis,
      prices: await modelPrices(),
      schema: SuggestTagAxisSchema,
      system: suggestTagAxisSystem(),
      prompt: suggestTagAxisInput(a.name),
    },
  )
  return Result.map(run, (r) => ({ axis: (r.output as { axis: Axis }).axis, model: r.model }))
}
