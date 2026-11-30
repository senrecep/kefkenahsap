import type { FieldHook, Where } from 'payload'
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
      const { totalDocs } = await req.payload.count({ collection: collection.slug as never, where, locale: req.locale === 'all' ? undefined : (req.locale ?? undefined), req })
      if (totalDocs === 0) return candidate
    }
  }

/** Slug field validation: anything but lowercase Latin, digits and dashes is refused. The hook transliterates Turkish,
 * Russian, German and Arabic first (#156), so this catches only what it could not convert. */
export const validSlug = (v: unknown): true | string =>
  !v || (typeof v === 'string' && /^[a-z0-9-]+$/.test(v)) ? true : 'Adres (slug) yalnızca küçük Latin harf, rakam ve tire içerebilir; ör. ahsap-deck.'
