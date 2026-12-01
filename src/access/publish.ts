import { APIError, type CollectionBeforeOperationHook, type GlobalBeforeOperationHook } from 'payload'

import { routing } from '@/i18n/routing'

import { roleOf } from './index'

type Args = {
  req?: { user?: unknown; locale?: string | null }
  draft?: boolean
  data?: { _status?: unknown }
  publishSpecificLocale?: string
  overrideAccess?: boolean
  where?: unknown
}

/**
 * Decisions 72/86 (#265): an editor publishes Turkish only. Payload publishes EVERY language on a non-draft save
 * without `publishSpecificLocale` ("Tüm dilleri yayınla", list view bulk publish, a bare REST PATCH), so for an editor a
 * publish must name the default locale; a version restore must be a draft one. Saving a draft and unpublishing stay open. Admins and system writes
 * (no user, or `overrideAccess: true`, e.g. the decision-70 hero publish) are not limited; REST, the admin UI and publishDoc run with
 * `overrideAccess: false`, so users stay limited. Must run after any hook that rewrites `publishSpecificLocale` (Homepage strips it).
 */
export const editorPublishesDefaultLocaleOnly: CollectionBeforeOperationHook & GlobalBeforeOperationHook = ({ args: raw, operation }) => {
  const args = raw as Args | undefined
  if (!args || args.overrideAccess === true || roleOf(args.req?.user) !== 'editor') return raw
  const status = args.data?._status
  const publishing =
    status === 'published' ||
    (operation === 'update' && !args.draft && status !== 'draft') ||
    // Restoring a version writes every language of it; only "restore as draft" stays open.
    (operation === 'restoreVersion' && !args.draft)
  // A new document holds only the language it is created in.
  const target = args.publishSpecificLocale ?? (operation === 'create' ? args.req?.locale : undefined)
  // A bulk update (by `where`) never sets req.locale from publishSpecificLocale and publishes req.locale, so both must be TR.
  const bulkOff = operation === 'update' && args.where !== undefined && args.req?.locale !== routing.defaultLocale
  if (publishing && (target !== routing.defaultLocale || bulkOff))
    throw new APIError('Türkçe dışındaki dilleri yalnızca yönetici yayınlayabilir. Taslak olarak kaydedebilirsiniz.', 403, null, true)
  return raw
}
