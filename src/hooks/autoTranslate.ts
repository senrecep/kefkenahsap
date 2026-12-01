import type { CollectionAfterChangeHook, CollectionBeforeChangeHook, Field } from 'payload'

import { roleOf } from '@/access'
import { aiAvailable } from '@/ai/models'
import { fieldTexts, TRANSLATE_SPECS, type TranslatableCollection } from '@/ai/translate/segments'
import { routing } from '@/i18n/routing'

/** #303: per-field provenance of the AI translations (src/ai/translate/doc.ts). Hidden; staff-only over the API. */
export const i18nSyncField: Field = { name: 'i18nSync', type: 'json', access: { read: ({ req }) => Boolean(roleOf(req.user)) }, admin: { hidden: true } }

/**
 * Only the translate job (`skipTranslate`) writes i18nSync. From anyone else it is ignored: the edit form resubmits the
 * hidden field with whatever it loaded, which would wipe what the job wrote meanwhile.
 */
export const keepI18nSync: CollectionBeforeChangeHook = ({ data, originalDoc, context }) =>
  context.skipTranslate ? data : { ...data, i18nSync: originalDoc?.i18nSync ?? null }

/**
 * Decision 80: a Turkish save that changes a translated field queues translateDoc. Never for other locales, the job's
 * own writes (`skipTranslate`), or with AI off. Never fails the save.
 */
export const queueTranslateDoc =
  (collection: TranslatableCollection): CollectionAfterChangeHook =>
  async ({ doc, previousDoc, req, context }) => {
    if (context.skipTranslate || req.locale !== routing.defaultLocale) return doc
    const spec = TRANSLATE_SPECS[collection]
    if (JSON.stringify(fieldTexts(doc, spec)) === JSON.stringify(fieldTexts(previousDoc, spec))) return doc
    try {
      // No `req` on either call: findGlobal would switch req.locale, and a failed insert inside the save's
      // transaction would abort the save itself.
      const settings = await req.payload.findGlobal({ slug: 'aiSettings', depth: 0 })
      if (!aiAvailable(settings.enabled)) return doc
      await req.payload.jobs.queue({ task: 'translateDoc', input: { collection, id: String(doc.id) } })
    } catch (err) {
      req.payload.logger.warn({ err, collection, id: doc.id }, 'translate: could not queue translateDoc')
    }
    return doc
  }
