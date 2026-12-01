import type { Payload, PayloadRequest } from 'payload'
import { Err } from 'tsentials/errors'
import { Result, ResultAsync } from 'tsentials/result'

import { routing } from '@/i18n/routing'

import { idOf, UPLOAD_KEYS } from './taxonomy'

/** One place a photo is shown (#278, decision 70). `field` is the dotted field path (`cover`, `seo.ogImage`, `layout.slides`, `body`). */
export type MediaUse = { collection: string; id: number | string; title: string; field: string }

const LOCALES = new Set<string>(routing.locales)

/**
 * The fields of a document (read with `locale: 'all'`, any depth) that show this photo: upload fields, and the rich-text
 * field around an upload node. Locale keys and row indexes are not part of the path; each field is listed once.
 */
export function mediaFields(doc: unknown, mediaId: number): string[] {
  const found = new Set<string>()
  const walk = (v: unknown, path: string, inRichText: boolean) => {
    if (Array.isArray(v)) return v.forEach((x) => walk(x, path, inRichText))
    if (!v || typeof v !== 'object') return
    const node = v as { type?: unknown; relationTo?: unknown; value?: unknown }
    if (inRichText && node.type === 'upload' && node.relationTo === 'media' && idOf(node.value) === mediaId) found.add(path)
    for (const [k, x] of Object.entries(v)) {
      // A Lexical value: everything below `root` belongs to the field that holds it.
      const richText = inRichText || (k === 'root' && (x as { type?: unknown } | null)?.type === 'root')
      const next = richText || LOCALES.has(k) ? path : path ? `${path}.${k}` : k
      if (!inRichText && UPLOAD_KEYS.has(k) && (Array.isArray(x) ? x : [x]).some((y) => idOf(y) === mediaId)) found.add(next)
      walk(x, next, richText)
    }
  }
  walk(doc, '', false)
  return [...found]
}

/** Rows for the documents given (published and latest-draft reads of the same document merge), in their order. */
export function whereUsedIn(sources: readonly { collection: string; id: number | string; title: string; doc: unknown }[], mediaId: number): MediaUse[] {
  const rows = new Map<string, MediaUse>()
  for (const s of sources)
    for (const field of mediaFields(s.doc, mediaId)) rows.set(`${s.collection}:${s.id}:${field}`, { collection: s.collection, id: s.id, title: s.title, field })
  return [...rows.values()]
}

const COLLECTIONS = ['projects', 'categories', 'guides', 'pages', 'regions', 'references'] as const
const GLOBALS = ['homepage', 'siteSettings'] as const

/**
 * #278: where this photo is shown, in the published and the latest draft version of every document and global, every
 * language. Plus the category the photo itself belongs to (its gallery: `media.category`). A trashed photo is found too.
 * With `as.req` (the agent, #306) every read runs as that user (`overrideAccess: false`) and a trashed photo is not found.
 * shortcut: reads every document of these collections (dozens today); move to per-field queries if they grow to thousands.
 */
export function loadWhereUsed(payload: Payload, mediaId: number, as?: { req: PayloadRequest }): ResultAsync<MediaUse[]> {
  return loadWhereUsedMany(payload, [mediaId], as).andThen((found) => {
    const uses = found.get(mediaId)
    return uses ? Result.success(uses) : Result.failure(Err.notFound('Media.NotFound', 'Fotoğraf bulunamadı; silinmiş olabilir.'))
  })
}

/** loadWhereUsed for several photos with one read of the documents (#309: an agent card of up to 50). A photo not found is left out. */
export function loadWhereUsedMany(payload: Payload, mediaIds: number[], as?: { req: PayloadRequest }): ResultAsync<Map<number, MediaUse[]>> {
  const scope = as ? { req: as.req, overrideAccess: false } : {}
  const tr = routing.defaultLocale
  const titleOf = (doc: Record<string, unknown>, key: string) => {
    const v = doc[key]
    return String((v && typeof v === 'object' ? (v as Record<string, unknown>)[tr] : v) ?? '')
  }
  return ResultAsync.try(
    async () => {
      const out = new Map<number, MediaUse[]>()
      const { docs: photos } = await payload.find({ collection: 'media', where: { id: { in: mediaIds } }, depth: 0, pagination: false, trash: !as, ...scope, select: { category: true } })
      if (!photos.length) return out
      const sources: { collection: string; id: number | string; title: string; doc: unknown }[] = []
      for (const draft of [false, true]) {
        for (const collection of COLLECTIONS) {
          const key = payload.collections[collection].config.admin.useAsTitle ?? 'id'
          const { docs } = await payload.find({ collection, draft, locale: 'all', pagination: false, depth: 0, ...scope })
          for (const doc of docs) sources.push({ collection, id: doc.id, title: titleOf(doc as never, key), doc })
        }
        for (const slug of GLOBALS) {
          const label = payload.config.globals.find((g) => g.slug === slug)?.label
          sources.push({ collection: slug, id: slug, title: typeof label === 'string' ? label : slug, doc: await payload.findGlobal({ slug, draft, locale: 'all', depth: 0, ...scope }) })
        }
      }
      const categoryIds = [...new Set(photos.map((p) => idOf(p.category)).filter((id) => id !== undefined))]
      const { docs: categories } = categoryIds.length
        ? await payload.find({ collection: 'categories', where: { id: { in: categoryIds } }, locale: tr, depth: 0, draft: true, pagination: false, select: { name: true }, ...scope })
        : { docs: [] }
      for (const photo of photos) {
        const uses = whereUsedIn(sources, photo.id)
        const category = categories.find((c) => c.id === idOf(photo.category))
        if (category) uses.push({ collection: 'categories', id: category.id, title: category.name ?? '', field: 'media.category' })
        out.set(photo.id, uses)
      }
      return out
    },
    (e) => {
      payload.logger.error({ err: e, mediaIds }, 'where used failed')
      return Err.unexpected('Media.WhereUsedFailed', 'Fotoğrafın kullanıldığı yerler okunamadı.')
    },
  )
}
