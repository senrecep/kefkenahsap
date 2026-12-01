import type { Payload, PayloadRequest } from 'payload'
import { Result } from 'tsentials/result'

import { routing, type Locale } from '@/i18n/routing'
import { OTHER_LOCALES } from '@/lib/media/tagCreate'
import type { AiSetting } from '@/payload-types'
import { modelPrices } from '../catalog'
import { aiModel, resolveChain, translateOutputCap } from '../models'
import { glossaryFrom, toSegmentMap, translateInput, translateSchema, translateSystem } from '../prompts/translate'
import { budgetedRun, usageUser } from '../reserve'

/**
 * #300 (decision 91): a new tag's name in the other site languages, suggested on the creation card. Nothing is written:
 * the names come back to the card, and only "Oluştur" saves the ones the user kept. One segment through the translate
 * task (its prompt, glossary, chain and budget), so no new AI task or setting is needed.
 */
export async function suggestTagNames(a: { payload: Payload; req: PayloadRequest; name: string; settings: AiSetting }): Promise<Result<{ names: Partial<Record<Locale, string>>; model: string }>> {
  const source = routing.defaultLocale
  const targets = [...OTHER_LOCALES]
  const segments = [{ id: 'name', text: a.name }]
  const run = await budgetedRun(
    a.payload,
    { task: 'translate', source: 'button', docRef: 'tags:new', userId: usageUser(a.req), budgetUsd: a.settings.monthlyBudgetUsd },
    {
      chain: resolveChain('translate', { translate: a.settings.translate }, process.env),
      getModel: aiModel('translate'),
      maxOutputTokens: translateOutputCap(a.name.length, targets.length),
      prices: await modelPrices(),
      schema: translateSchema(targets),
      system: translateSystem({ glossary: glossaryFrom(a.settings.glossary), source, targets }),
      prompt: translateInput(segments, source, targets),
    },
  )
  if (!run.ok) return run
  const mapped = toSegmentMap(run.value.output as { items: Record<string, string>[] }, segments, targets)
  if (!mapped.ok) return mapped
  return Result.success({ names: Object.fromEntries(targets.map((t) => [t, mapped.value[t]!.name!])), model: run.value.model })
}
