import { addDataAndFileToRequest, commitTransaction, initTransaction, killTransaction, type Endpoint } from 'payload'

import { roleOf } from '@/access'
import { isJsonRequest } from '@/ai/guard'
import { findSimilarTag, parseNewTag, tagSaveFailure } from '@/lib/media/tagCreate'
import { slugify } from '@/lib/slug'
import type { TagRef } from '@/lib/media/taxonomy'

const fail = (status: number, code: string, message: string) => Response.json({ code, message }, { status })

/**
 * POST /api/tags/quick { name, axis, names?, mediaId? } (#300, decision 76): "+ Oluştur" and the new-tag card in
 * Fotoğraflar. Staff only (the editor too: Tags is hidden from his menu, not closed to him). A name whose slug an
 * existing tag already has returns that tag instead of a second one. The Turkish tag, the other-language names the user
 * confirmed (decision 91) and the photo link are one transaction: Tags has no drafts, so a half-made tag would be live.
 */
export const tagQuickEndpoint: Endpoint = {
  path: '/quick',
  method: 'post',
  handler: async (req) => {
    if (!req.user) return fail(401, 'Auth.Required', 'Bu işlem için yönetim paneline giriş yapın.')
    if (!roleOf(req.user)) return fail(403, 'Auth.Forbidden', 'Bu işlem için yetkiniz yok.')
    if (!isJsonRequest(req.headers)) return fail(415, 'Tag.BadContentType', 'İstek JSON olmalı.')
    await addDataAndFileToRequest(req)
    const parsed = parseNewTag(req.data)
    if (!parsed.ok) return fail(400, parsed.errors[0]!.code, parsed.errors[0]!.description)
    const { name, axis, names, mediaId } = parsed.value
    const { payload } = req

    const shouldCommit = await initTransaction(req)
    try {
      const all = await payload.find({ collection: 'tags', locale: 'tr', depth: 0, pagination: false, select: { axis: true, slug: true, name: true }, req })
      const refs: TagRef[] = all.docs.map((t) => ({ id: t.id, axis: t.axis, slug: t.slug ?? '', name: t.name }))
      const similar = findSimilarTag(name, refs)
      let tag = similar.hasValue ? similar.value : undefined
      const media = mediaId === undefined ? undefined : await payload.findByID({ collection: 'media', id: mediaId, locale: 'tr', depth: 0, disableErrors: true, req })
      if (mediaId !== undefined && !media) {
        await killTransaction(req)
        return fail(404, 'Media.NotFound', 'Fotoğraf bulunamadı; silinmiş olabilir.')
      }
      if (!tag) {
        const doc = await payload.create({ collection: 'tags', locale: 'tr', data: { name, axis }, depth: 0, overrideAccess: false, req })
        for (const [locale, value] of Object.entries(names)) {
          // The slug is passed explicitly: #293's slugFrom would give a generated slug a silent -2, but a name another tag
          // already has in this language must be refused (unique index → Tag.Clash), not become a second tag of that name.
          const slug = slugify(value, undefined, locale)
          await payload.update({ collection: 'tags', id: doc.id, locale: locale as never, data: { name: value, ...(slug.ok ? { slug: slug.value } : {}) }, depth: 0, overrideAccess: false, req })
        }
        tag = { id: doc.id, axis: doc.axis, slug: doc.slug ?? '', name: doc.name }
      }
      const current = (media?.tags ?? []).map((t) => (typeof t === 'number' ? t : t.id))
      if (media && !current.includes(tag.id))
        await payload.update({ collection: 'media', id: media.id, locale: 'tr', data: { tags: [...current, tag.id] }, depth: 0, overrideAccess: false, req })
      if (shouldCommit) await commitTransaction(req)
      return Response.json({ tag, created: !similar.hasValue })
    } catch (e) {
      await killTransaction(req)
      // Edge: a unique clash, a hook's Turkish public error or a fixed Turkish text (src/lib/media/tagCreate.ts).
      req.payload.logger.warn({ err: e, msg: 'tags quick: not created' })
      const f = tagSaveFailure(e)
      return fail(f.status, f.code, f.message)
    }
  },
}
