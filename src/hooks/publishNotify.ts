import type { CollectionAfterChangeHook, CollectionBeforeChangeHook } from 'payload'

import { liveLocales, newlyLive } from '@/lib/publish/notify'
import { notifyLocales, readMain } from '@/lib/publish/notifyLocales'
import type { PublishCollection } from '@/lib/publish/publishDoc'

const key = (slug: string, id: unknown) => `publishNotify:${slug}:${String(id)}`
/**
 * #266 part 1: before a non-draft save by a user, remember which languages are live. `previousDoc` can't tell: it is
 * the latest version (maybe a draft) in one language. Draft saves are skipped (Payload marks them before this hook).
 */
export const rememberLiveLocales: CollectionBeforeChangeHook = async ({ collection, data, operation, originalDoc, req }) => {
  if (operation !== 'update' || !req.user || data._status === 'draft' || !originalDoc) return data
  req.context[key(collection.slug, originalDoc.id)] = liveLocales(await readMain(req, collection.slug as PublishCollection, originalDoc.id), collection.admin.useAsTitle ?? 'title')
  return data
}

/**
 * #266 part 2 (decision 72): e-mail the owner when the save made a language live: a first publish, or EN published
 * while TR already was (not a draft → published change). Writes without a user (seed, jobs) send nothing; publishes
 * outside this path call notifyPublished themselves. Never throws: it runs inside the publish transaction.
 * The read of the main doc must happen here (same transaction); the Resend call is not awaited, so it never holds the
 * transaction open. shortcut: the e-mail is best effort and starts before commit, so a publish rolled back after this
 * hook can still mail the owner; upgrade to an after-commit job if that ever happens in practice.
 */
export const notifyOnPublish: CollectionAfterChangeHook = async ({ collection, data, doc, operation, req }) => {
  if (!req.user || data._status === 'draft' || doc._status !== 'published') return doc
  const slug = collection.slug as PublishCollection
  const before = operation === 'create' ? [] : (req.context[key(slug, doc.id)] as string[] | undefined)
  if (!before) return doc
  try {
    await notifyLocales(req, slug, doc.id, (main, titleKey) => newlyLive(before, liveLocales(main, titleKey)))
  } catch (err) {
    req.payload.logger.error({ err, collection: slug, id: doc.id }, 'publish notification failed')
  }
  return doc
}
