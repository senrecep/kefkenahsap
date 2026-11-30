import type { Payload, PayloadRequest } from 'payload'
import { Err } from 'tsentials/errors'
import { ResultAsync } from 'tsentials/result'

import { routing } from '@/i18n/routing'
import { localizedPathname } from '@/lib/i18n/pathname'
import { notifyPublished } from '@/lib/publish/notify'

import { heroPhotoIds, swapHero } from './hero'

type Layout = Parameters<typeof swapHero>[0]
const tr = routing.defaultLocale
const home = (payload: Payload, draft: boolean) => payload.findGlobal({ slug: 'homepage', locale: tr, draft, depth: 0 })

/** Decision 70/91: the photo is the hero image/mobileImage of the published homepage or of its latest draft. */
export const isHomeHeroPhoto = async (payload: Payload, mediaId: number) =>
  (await Promise.all([home(payload, false), home(payload, true)])).some((h) => heroPhotoIds(h.layout as unknown as Layout).includes(mediaId))

/**
 * Decision 70/91 (#278): put `newMediaId` where `mediaId` is the hero photo and publish only that. Stops when the homepage
 * has an unpublished draft: the publish would take it live (the Homepage global always publishes every language).
 * A system write (`overrideAccess`): an editor may not publish the homepage otherwise (src/access/publish.ts); the
 * endpoint checks staff. The owner gets the publish e-mail (decision 72), best effort.
 */
export function replaceHero(a: { req: PayloadRequest; mediaId: number; newMediaId: number }): ResultAsync<{ fields: string[] }> {
  const { req, mediaId, newMediaId } = a
  const { payload } = req
  if (newMediaId === mediaId) return ResultAsync.failure(Err.validation('Hero.SamePhoto', 'Yeni fotoğraf eskisiyle aynı.'))
  const failed = (e: unknown) => {
    payload.logger.error({ err: e, mediaId, newMediaId }, 'replace hero failed')
    return Err.unexpected('Hero.Failed', 'Ana sayfa fotoğrafı değiştirilemedi.')
  }
  return ResultAsync.try(() => payload.findByID({ collection: 'media', id: newMediaId, depth: 0, disableErrors: true, select: { status: true } }), failed)
    .ensure((m) => Boolean(m), Err.notFound('Hero.NewPhotoNotFound', 'Seçilen fotoğraf bulunamadı; silinmiş olabilir.'))
    .andThen(() => ResultAsync.try(() => Promise.all([home(payload, true), home(payload, false)]), failed))
    .ensure(([latest]) => latest._status !== 'draft', Err.conflict('Hero.PendingDraft', 'Ana sayfada yayınlanmamış değişiklik var.'))
    .andThen(([, published]) => swapHero((published.layout ?? []) as unknown as Layout, mediaId, newMediaId))
    .andThen(({ layout, fields }) =>
      ResultAsync.try(
        // One locale: block ids are kept, so the other languages' texts stay on their sections (#213).
        () => payload.updateGlobal({ slug: 'homepage', locale: tr, draft: false, depth: 0, overrideAccess: true, req, data: { layout: layout as never, _status: 'published' } }),
        failed,
      ).map(() => ({ fields })),
    )
    .tap(() => {
      // The photo is the same in every language; the e-mail links the Turkish homepage.
      void notifyPublished({
        req,
        kind: 'Ana sayfa',
        title: 'Ana sayfa fotoğrafı değişti',
        locales: [tr],
        paths: { [tr]: localizedPathname(routing, { locale: tr, href: '/' }) },
        adminPath: '/admin/globals/homepage',
      }).then((r) => {
        if (!r.ok) payload.logger.error({ err: r.errors[0]?.description }, 'publish notification failed')
      })
    })
}

