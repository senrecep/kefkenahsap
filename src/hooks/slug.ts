import { ValidationError, type CollectionBeforeChangeHook, type CollectionSlug, type FieldHook, type Where } from 'payload'
import { Result } from 'tsentials/result'

import { slugify } from '@/lib/slug'

/** Fills an empty localized slug from another field of the same locale. */
export const slugFrom =
  (source: string): FieldHook =>
  async ({ value, siblingData, operation, originalDoc, req, collection }) => {
    if (typeof value === 'string' && value.trim()) {
      const r = slugify(value, undefined, req?.locale ?? undefined)
      return Result.isSuccess(r) ? r.value : value
    }
    // Once a document has a slug, a name change must not silently move its URL.
    if (operation === 'update' && originalDoc?.slug && value === undefined) return value
    const from = siblingData?.[source]
    if (typeof from !== 'string') return value
    const r = slugify(from, undefined, req?.locale ?? undefined)
    if (!Result.isSuccess(r)) return value
    if (!collection || !req?.payload) return r.value
    // A generated slug gets the first free -N suffix: editors cannot see the slug (#293), so a title clash must not fail the save.
    // A slug typed by hand is left alone; the unique index then reports it on the visible field.
    for (let n = 1; ; n++) {
      const candidate = n === 1 ? r.value : `${r.value}-${n}`
      const where: Where = { slug: { equals: candidate } }
      if (originalDoc?.id != null) where.id = { not_equals: originalDoc.id }
      // trash: a doc in the trash keeps its slug (#283), so a generated slug skips it too.
      const { totalDocs } = await req.payload.count({ collection: collection.slug as never, where, trash: true, locale: req.locale === 'all' ? undefined : (req.locale ?? undefined), req })
      if (totalDocs === 0) return candidate
    }
  }

/** Slug field validation: anything but lowercase Latin, digits and dashes is refused. The hook transliterates Turkish,
 * Russian, German and Arabic first (#156), so this catches only what it could not convert. */
export const validSlug = (v: unknown): true | string =>
  !v || (typeof v === 'string' && /^[a-z0-9-]+$/.test(v)) ? true : 'Adres (slug) yalnızca küçük Latin harf, rakam ve tire içerebilir; ör. ahsap-deck.'

/**
 * #283: the slug's unique index sits in `*_locales` and `deleted_at` on the parent, so a doc in the trash keeps its slug
 * for 7 days and a new doc with it would hit the DB's generic unique error. Name the trashed doc instead, with the link
 * to it in the trash. Runs on draft saves too (field `validate` does not).
 */
export const trashedSlugGuard: CollectionBeforeChangeHook = async ({ collection, data, originalDoc, req }) => {
  const locale = req.locale
  if (typeof data.slug !== 'string' || !data.slug || !locale || locale === 'all') return data
  const { docs } = await req.payload.find({
    collection: collection.slug as CollectionSlug,
    locale: locale as never,
    fallbackLocale: false,
    trash: true,
    depth: 0,
    limit: 1,
    pagination: false,
    where: { and: [{ slug: { equals: data.slug } }, { deletedAt: { exists: true } }, ...(originalDoc?.id ? [{ id: { not_equals: originalDoc.id } }] : [])] },
    // A copy: the Local API writes locale/fallbackLocale onto req, which the ongoing save still uses.
    req: { ...req },
  })
  const held = docs[0] as unknown as Record<string, unknown> | undefined
  if (!held) return data
  const title = String(held[collection.admin.useAsTitle ?? 'title'] ?? data.slug)
  const message = `Bu adres çöp kutusundaki ‘${title}’ kaydında. Geri yükleyin ya da başka bir ad seçin. Çöp kutusu: /admin/collections/${collection.slug}/trash/${held.id}`
  throw new ValidationError({ collection: collection.slug, errors: [{ path: 'slug', message }], req }, req.t)
}
