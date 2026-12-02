import type { PayloadRequest } from 'payload'
import { Err, ErrorMetadata } from 'tsentials/errors'
import { ResultAsync } from 'tsentials/result'

import { routing, type Locale } from '@/i18n/routing'

/** The collections with drafts (versions.drafts); the Homepage global always publishes every language and is not here. */
export const PUBLISH_COLLECTIONS = ['guides', 'pages', 'projects', 'categories', 'regions'] as const
export type PublishCollection = (typeof PUBLISH_COLLECTIONS)[number]

/**
 * #265, PLAN §15.3: the one way code publishes a document. It publishes only the request's language (or the default
 * one), never every language, so a pending AI translation draft stays off the site. Access is the caller's
 * (`overrideAccess: false`): an editor can publish only Turkish (src/access/publish.ts).
 */
export function publishDoc(a: { req: PayloadRequest; collection: PublishCollection; id: number | string; data?: Record<string, unknown>; depth?: number }) {
  const locale = a.req.locale ?? routing.defaultLocale
  if (!routing.locales.includes(locale as Locale)) return ResultAsync.failure(Err.validation('Publish.InvalidLocale', `Bilinmeyen dil: ${locale}`))
  return ResultAsync.try(
    () =>
      a.req.payload.update({
        collection: a.collection,
        id: a.id,
        locale: locale as Locale,
        publishSpecificLocale: locale,
        draft: false,
        ...(a.depth === undefined ? {} : { depth: a.depth }),
        overrideAccess: false,
        req: a.req,
        data: { ...a.data, _status: 'published' },
      }),
    (e) => {
      const status = (e as { status?: number })?.status
      if (status === 403) return Err.forbidden('Publish.Forbidden', 'Bu dili yayınlama yetkiniz yok.')
      if (status === 404) return Err.notFound('Publish.NotFound', 'Yayınlanacak kayıt bulunamadı.')
      // A validation error keeps its message and field errors so the caller can show what is missing.
      if (status === 400) return Err.validation('Publish.Invalid', String((e as Error).message), ErrorMetadata.fromRecord({ errors: (e as { data?: { errors?: unknown } }).data?.errors ?? [] }))
      a.req.payload.logger.error({ err: e, collection: a.collection, id: a.id }, 'publishDoc failed')
      return Err.unexpected('Publish.Failed', 'Yayınlanamadı.')
    },
  )
}
