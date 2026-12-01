import type { Payload, PayloadRequest } from 'payload'
import { Err } from 'tsentials/errors'
import { ResultAsync } from 'tsentials/result'

import { routing } from '@/i18n/routing'
import { localizedPathname } from '@/lib/i18n/pathname'
import { idOf } from '@/lib/media/taxonomy'
import { notifyPublished } from '@/lib/publish/notify'

import { heroPhotoIds, swapHero } from './hero'

type Layout = Parameters<typeof swapHero>[0]
const tr = routing.defaultLocale
const home = (payload: Payload, draft: boolean) => payload.findGlobal({ slug: 'homepage', locale: tr, draft, depth: 0 })

/** Decision 70/91: the hero image/mobileImage photos of the published homepage and of its latest draft. */
export const homeHeroPhotoIds = (payload: Payload): ResultAsync<Set<number>> =>
  ResultAsync.try(
    () => Promise.all([home(payload, false), home(payload, true)]),
    (e) => {
      payload.logger.error({ err: e }, 'hero photo check failed')
      return Err.unexpected('Hero.ReadFailed', 'Ana sayfa fotoğrafı okunamadı.')
    },
  ).map((homes) => new Set(homes.flatMap((h) => heroPhotoIds(h.layout as unknown as Layout))))

export const isHomeHeroPhoto = (payload: Payload, mediaId: number): ResultAsync<boolean> => homeHeroPhotoIds(payload).map((ids) => ids.has(mediaId))

/**
 * The publish re-validates every slide (approved only, not in the trash), even ones it does not change; a slide trashed
 * (allowed, decision 91) or hidden since would fail it. Checked first so the editor gets a clear message.
 */
async function slidesStillValid(payload: Payload, layout: Layout) {
  const ids = [...new Set(layout.flatMap((b) => (b.blockType === 'hero' && Array.isArray(b.slides) ? b.slides : [])).map(idOf))].filter((id): id is number => id !== undefined)
  if (!ids.length) return true
  const { totalDocs } = await payload.count({ collection: 'media', where: { and: [{ id: { in: ids } }, { status: { equals: 'approved' } }] } })
  return totalDocs === ids.length
}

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
    .ensure(
      ({ layout }) => slidesStillValid(payload, layout),
      Err.conflict('Hero.StaleSlides', 'Ana sayfa slaytlarında artık görünmeyen bir fotoğraf var. Yönetici ana sayfadan çıkarmadan fotoğraf değiştirilemez.'),
    )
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

