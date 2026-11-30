import type { CollectionAfterChangeHook, CollectionBeforeChangeHook, PayloadRequest } from 'payload'

import { routing } from '@/i18n/routing'
import { cmsPagePath } from '@/lib/i18n/cms-pages'
import { localizedPathname } from '@/lib/i18n/pathname'
import { liveLocales, newlyLive, notifyPublished } from '@/lib/publish/notify'
import type { PublishCollection } from '@/lib/publish/publishDoc'

// Not @/i18n/navigation: payload.config also loads under plain Node ESM, where next-intl/server and next/link fail.
const route = (pathname: '/rehber/[slug]' | '/projeler/[slug]' | '/bolgeler/[slug]') => (locale: string, slug: string) =>
  localizedPathname(routing, { locale, href: { pathname, params: { slug } } })
const PAGE_PATH: Record<PublishCollection, (locale: string, slug: string) => string> = {
  guides: route('/rehber/[slug]'),
  projects: route('/projeler/[slug]'),
  regions: route('/bolgeler/[slug]'),
  categories: (locale, category) => localizedPathname(routing, { locale, href: { pathname: '/[category]', params: { category } } }),
  pages: cmsPagePath,
}

const key = (slug: string, id: unknown) => `publishNotify:${slug}:${String(id)}`
/**
 * The main (published) doc in every language, inside the publish transaction (same transactionID). A shallow copy of
 * `req`: the Local API overwrites req.locale ('all' here) and req.context, which the ongoing save still uses.
 * `trash: true`: the doc may be in the trash (an admin's trash PATCH). A failed findByID kills the shared transaction
 * even when the hook catches the error, which silently rolled that PATCH back (#283); `disableErrors` keeps it a null.
 */
const readMain = async (req: PayloadRequest, collection: PublishCollection, id: number | string) =>
  ((await req.payload.findByID({ collection, id, locale: 'all', draft: false, trash: true, depth: 0, overrideAccess: true, disableErrors: true, req: { ...req } })) ?? {}) as unknown as Record<string, unknown>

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

/**
 * Reads the main doc (inside the caller's transaction) and e-mails the owner about the locales `which` picks from it.
 * The Resend call is not awaited. Shared by the publish hook and the restore seam (#283), which skips the hooks.
 */
export async function notifyLocales(
  req: PayloadRequest,
  slug: PublishCollection,
  id: number | string,
  which: (main: Record<string, unknown>, titleKey: string) => string[],
): Promise<void> {
  const { config } = req.payload.collections[slug]
  const main = await readMain(req, slug, id)
  const titleKey = config.admin.useAsTitle ?? 'title'
  const locales = which(main, titleKey)
  if (!locales.length) return
  const field = (name: string, l: string) => String((main[name] as Record<string, unknown> | undefined)?.[l] ?? '')
  const label = config.labels.singular
  void notifyPublished({
    req,
    kind: typeof label === 'string' ? label : slug,
    title: field(titleKey, locales[0]!),
    locales,
    paths: Object.fromEntries(locales.map((l) => [l, PAGE_PATH[slug](l, field('slug', l))])),
    adminPath: `/admin/collections/${slug}/${id}`,
  }).then((result) => {
    if (!result.ok) req.payload.logger.error({ err: result.errors[0]?.description, collection: slug, id }, 'publish notification failed')
  })
}
