import type { Payload, PayloadRequest, Where } from 'payload'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'

import { routing } from '@/i18n/routing'
import { contentLocales } from '@/lib/i18n/published'
import { slugify } from '@/lib/slug'
import { type I18nSync, planSync, rebasePlan, settleSync, type SyncPlan } from '@/lib/media/i18nSync'
import { modelPrices } from '../catalog'
import { aiModel, resolveChain, translateOutputCap } from '../models'
import { glossaryFrom, toSegmentMap, TRANSLATE_PROMPT_VERSION, translateInput, translateSchema, translateSystem } from '../prompts/translate'
import { budgetedRun } from '../reserve'
import { MAX_SOURCE_CHARS } from './run'
import { applySegments, clearFields, collectSegments, fieldTexts, isTranslatable, onlyFields, sourceChars, specFields, TRANSLATE_SPECS, type Segment } from './segments'

type Doc = Record<string, unknown>
type Sync = I18nSync<string>

/**
 * Decision 91: the non-default locales the site already serves (getContentLocales' rule: a published service is live
 * in it), read uncached since this runs in a job; no locale is named in code. A language goes live by hand first.
 */
export async function autoTranslateTargets(payload: Payload, req?: PayloadRequest) {
  const { docs } = await payload.find({ collection: 'categories', locale: 'all', where: { _status: { equals: 'published' } }, select: { name: true, slug: true }, pagination: false, depth: 0, req })
  return contentLocales(docs as never).filter((l) => l !== routing.defaultLocale)
}

/**
 * #303 (decision 80): brings a document's other locales in step with its Turkish text, writing them as DRAFT versions
 * only (`draft: true`, never `_status`), so nothing goes live without the admin publishing that language. Tags have no
 * drafts (decision 102): their names are written live, in served languages only, like photos (decision 90). Per field
 * provenance (`i18nSync`, the photo pattern of #203): a field is rewritten only while its text is empty or still the
 * AI's; a hand-edited one is kept and its locale marked stale. A TR text the provenance already covers is not sent to
 * the model at all, so a repeated "Taslak kaydet" costs nothing. Writes carry `skipTranslate` (no new job).
 */
export async function syncDocLocales(a: {
  payload: Payload
  req: PayloadRequest
  collection: string
  id: number | string
}): Promise<Result<{ locales: string[]; stale: string[]; model?: string; promptVersion: string }>> {
  const { payload, req, collection, id } = a
  // The Homepage (and anything else outside TRANSLATE_SPECS) is never written by the AI: it publishes every language.
  if (!isTranslatable(collection)) return Result.failure(Err.validation('Translate.NotTranslatable', `${collection} is not auto-translated`))
  const spec = TRANSLATE_SPECS[collection]
  const fields = specFields(spec)
  const tr = routing.defaultLocale
  const targets = await autoTranslateTargets(payload, req)

  const readAll = async (): Promise<Record<string, Doc> | null> => {
    const docs: Record<string, Doc> = {}
    for (const locale of [tr, ...targets]) {
      const doc = await payload.findByID({ collection, id, locale, fallbackLocale: false, draft: true, depth: 0, disableErrors: true, req })
      if (!doc) return null
      docs[locale] = doc as unknown as Doc
    }
    return docs
  }
  const docs = await readAll()
  if (!docs) return Result.failure(Err.notFound('Translate.NotFound', `${collection} ${id}`))
  const others = (d: Record<string, Doc>) => Object.fromEntries(targets.map((l) => [l, fieldTexts(d[l], spec)]))
  const trTexts = fieldTexts(docs[tr], spec)
  const base = (docs[tr]!.i18nSync ?? null) as Sync | null
  // Every field counts as changed: the provenance hashes decide what really needs the model.
  let plan = planSync({ tr: trTexts, locales: others(docs), sync: { ...base, pending: fields }, force: false, fields })
  const save = (locale: string, data: Doc) =>
    payload.update({ collection, id, locale: locale as typeof tr, draft: true, data, context: { skipTranslate: true }, req, depth: 0 })

  const locales = Object.keys(plan.translate)
  const written: Record<string, Record<string, string>> = {}
  let out: Record<string, Record<string, string>> = {}
  let model: string | undefined
  if (locales.length) {
    const perTarget = new Map(locales.map((l) => [l, collectSegments(docs[tr], {}, onlyFields(spec, plan.translate[l]!))]))
    const segments = [...new Map([...perTarget.values()].flat().map((s): [string, Segment] => [s.id, s])).values()]
    const chars = sourceChars(segments)
    const settings = await payload.findGlobal({ slug: 'aiSettings', req })
    const run =
      chars > MAX_SOURCE_CHARS
        ? Result.failure(Err.validation('Translate.TooLong', `${chars} source chars > ${MAX_SOURCE_CHARS}`))
        : await budgetedRun(
            payload,
            { task: 'translate', source: 'job', docRef: `${collection}:${id}`, budgetUsd: settings.monthlyBudgetUsd },
            {
              chain: resolveChain('translate', { translate: settings.translate }, process.env),
              getModel: aiModel('translate'),
              maxOutputTokens: translateOutputCap(chars, locales.length),
              prices: await modelPrices(),
              schema: translateSchema(locales),
              system: translateSystem({ glossary: glossaryFrom(settings.glossary), source: tr, targets: locales }),
              prompt: translateInput(segments, tr, locales),
            },
          )
    const mapped = run.ok ? toSegmentMap(run.value.output as { items: Record<string, string>[] }, segments, locales) : run
    if (!mapped.ok) {
      // Nothing written: the planned locales are marked stale ("failed") so the admin sees they are behind.
      await save(tr, { i18nSync: settleSync({ sync: base, tr: trTexts, plan, written: {}, failed: true }) })
      return Result.failure(mapped.errors[0]!)
    }
    if (run.ok) model = run.value.model
    out = Object.fromEntries(locales.map((l) => [l, Object.fromEntries(perTarget.get(l)!.map((s) => [s.id, mapped.value[l]![s.id]!]))]))
  }

  // The record as it is now: a field a person changed during the model call is dropped and its locale marked edited.
  const fresh = await readAll()
  if (!fresh) return Result.failure(Err.notFound('Translate.NotFound', `${collection} ${id}`))
  plan = rebasePlan(plan, others(docs), others(fresh))
  let sync: Sync = (fresh[tr]!.i18nSync ?? base ?? {}) as Sync
  let saved = JSON.stringify(sync)
  const touched = [...new Set([...Object.keys(plan.translate), ...Object.keys(plan.clear)])]
  const taken: string[] = []
  for (const locale of touched) {
    const tFields = plan.translate[locale] ?? []
    const translated = applySegments(docs[tr], fresh[locale], onlyFields(spec, tFields), out[locale] ?? {})
    const data = { ...translated, ...clearFields({ ...fresh[locale], ...translated }, spec, plan.clear[locale] ?? []) }
    if (collection === 'tags' && tFields.includes('name') && (await tagNameTaken(payload, req, id, locale, data.name))) {
      // Decision 102: a name another tag has in this language would go live as a second tag of that name (slugFrom's
      // silent -2); the hand path refuses it (tagQuick). Nothing is written and the locale is marked behind.
      sync = settleSync({ sync, tr: trTexts, plan: { translate: { [locale]: tFields }, clear: {}, edited: [] }, written: {}, failed: true })
      taken.push(locale)
      continue
    }
    const texts = fieldTexts(data, spec)
    written[locale] = Object.fromEntries(tFields.map((f) => [f, texts[f]!]))
    const only: SyncPlan<string> = {
      translate: tFields.length ? { [locale]: tFields } : {},
      clear: plan.clear[locale] ? { [locale]: plan.clear[locale]! } : {},
      edited: plan.edited,
    }
    // Text and its provenance in one write: fresh AI text never exists without the record that marks it as the AI's.
    sync = settleSync({ sync, tr: trTexts, plan: only, written: { [locale]: written[locale]! }, failed: false })
    await save(locale, { ...data, i18nSync: sync })
    saved = JSON.stringify(sync)
  }
  if (!touched.length) sync = settleSync({ sync, tr: trTexts, plan: { translate: {}, clear: {}, edited: plan.edited }, written: {}, failed: false })
  if (JSON.stringify(sync) !== saved) await save(tr, { i18nSync: sync })
  return Result.success({
    locales: Object.keys(plan.translate).filter((l) => !taken.includes(l)),
    stale: [...plan.edited, ...taken],
    promptVersion: TRANSLATE_PROMPT_VERSION,
    ...(model && { model }),
  })
}

/** Another tag (trashed ones too: they keep their slug, #283) already has this name's slug in the locale. */
async function tagNameTaken(payload: Payload, req: PayloadRequest, id: number | string, locale: string, name: unknown) {
  const slug = typeof name === 'string' ? slugify(name, undefined, locale) : null
  if (!slug?.ok) return false
  const where: Where = { slug: { equals: slug.value }, id: { not_equals: id } }
  const { totalDocs } = await payload.count({ collection: 'tags', where, trash: true, locale: locale as never, req })
  return totalDocs > 0
}
