import type { Payload } from 'payload'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'

import { routing } from '@/i18n/routing'
import { awaitingLocales, type I18nSync, type Texts } from '@/lib/media/i18nSync'
import { autoTranslateTargets } from './doc'
import { fieldTexts, TRANSLATE_SPECS, type TranslatableCollection } from './segments'

export type PendingTranslation = { collection: TranslatableCollection; id: number; title: string; locales: string[] }

/**
 * #303 "Çevirisi bekleyenler": documents with a locale the AI drafted (provenance) whose draft text is not published
 * yet (awaitingLocales), in a language the site serves. The admin opens each, checks the language and publishes it.
 */
export async function pendingTranslations(payload: Payload): Promise<Result<PendingTranslation[]>> {
  const run = await Result.tryAsync(
    async () => {
      const out: PendingTranslation[] = []
      // Same source as the job: a language the site does not serve yet never waits here.
      const active = await autoTranslateTargets(payload)
      for (const collection of Object.keys(TRANSLATE_SPECS) as TranslatableCollection[]) {
        const spec = TRANSLATE_SPECS[collection]
        const find = (locale: string, draft: boolean, ids?: number[]) =>
          payload.find({ collection, locale: locale as 'tr', fallbackLocale: false, draft, depth: 0, pagination: false, ...(ids && { where: { id: { in: ids } } }) })
        const docs = (await find(routing.defaultLocale, true)).docs as unknown as (Record<string, unknown> & { id: number; i18nSync?: I18nSync<string> | null })[]
        const withProv = docs.filter((d) => Object.keys(d.i18nSync?.prov ?? {}).length)
        if (!withProv.length) continue
        const ids = withProv.map((d) => d.id)
        const locales = [...new Set(withProv.flatMap((d) => Object.keys(d.i18nSync!.prov!)))]
        const texts = async (draft: boolean) => {
          const byLocale: Record<string, Map<number, Texts<string>>> = {}
          for (const l of locales) byLocale[l] = new Map((await find(l, draft, ids)).docs.map((d) => [d.id as number, fieldTexts(d as never, spec)]))
          return (id: number) => Object.fromEntries(locales.map((l) => [l, byLocale[l]!.get(id) ?? {}]))
        }
        const [draft, published] = [await texts(true), await texts(false)]
        for (const d of withProv) {
          // In localization order (jsonb does not keep the key order).
          const awaiting = awaitingLocales(d.i18nSync, draft(d.id), published(d.id))
          const waiting = active.filter((l) => awaiting.includes(l))
          if (waiting.length) out.push({ collection, id: d.id, title: String(d[spec.title] ?? ''), locales: waiting })
        }
      }
      return out
    },
    (e) => Err.unexpected('Translate.PendingFailed', String((e as Error)?.message ?? e).slice(0, 300)),
  )
  return run.ok ? Result.success(run.value) : run
}
