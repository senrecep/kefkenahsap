import { addDataAndFileToRequest, type Endpoint } from 'payload'
import { Result } from 'tsentials/result'
import { SystemDateTimeProvider } from 'tsentials/time'

import { roleOf } from '@/access'
import { isJsonRequest } from '@/ai/guard'
import { checkApprovable, parseBulk } from '@/lib/media/bulk'

const fail = (status: number, code: string, message: string) => Response.json({ code, message }, { status })

type Skip = { id: number; code: string; reason: string }

/**
 * POST /api/media/bulk { action, ids, category? } (#285): Fotoğraflar "Seç" bar and "Tümünü onayla". Staff only, at most
 * 50 photos. Each photo is a normal update with `req`, so access, the publish gate, the approve-time tags (read once per
 * request) and the seoRename/translation jobs behave as on a single save, and one photo failing never undoes another.
 * #286: `trash`/`restore` are the same update Payload's own trash makes (decision 96): the delete access split, the
 * server trash time and the hero guard (a hero photo comes back as failed with its Turkish message) all apply.
 */
export const mediaBulkEndpoint: Endpoint = {
  path: '/bulk',
  method: 'post',
  handler: async (req) => {
    if (!req.user) return fail(401, 'Auth.Required', 'Bu işlem için yönetim paneline giriş yapın.')
    if (!roleOf(req.user)) return fail(403, 'Auth.Forbidden', 'Bu işlem için yetkiniz yok.')
    if (!isJsonRequest(req.headers)) return fail(415, 'Media.BulkBadContentType', 'İstek JSON olmalı.')
    await addDataAndFileToRequest(req)
    const parsed = parseBulk(req.data)
    if (!parsed.ok) return fail(400, parsed.errors[0]!.code, parsed.errors[0]!.description)
    const { action, ids, category } = parsed.value

    if (category !== undefined) {
      const cat = await req.payload.findByID({ collection: 'categories', id: category, depth: 0, draft: true, disableErrors: true, req })
      if (!cat) return fail(400, 'Media.BulkCategoryNotFound', 'Kategori bulunamadı; silinmiş olabilir.')
    }
    const trash = action === 'trash' || action === 'restore'
    const { docs } = await req.payload.find({
      collection: 'media',
      where: { id: { in: ids } },
      locale: 'tr',
      depth: 0,
      pagination: false,
      select: { status: true, alt: true, aiSuggestion: true, deletedAt: true },
      trash,
      req,
    })

    const done: number[] = []
    const skipped: Skip[] = []
    const failed: { id: number; message: string }[] = []
    for (const id of ids) {
      const doc = docs.find((d) => d.id === id)
      if (!doc) {
        skipped.push({ id, code: 'Media.NotFound', reason: 'Fotoğraf bulunamadı; silinmiş olabilir.' })
        continue
      }
      if (action === 'approve' || action === 'approveReady') {
        const ok = checkApprovable(doc, { onlyReady: action === 'approveReady' })
        if (Result.isFailure(ok)) {
          skipped.push({ id, code: ok.errors[0]!.code, reason: ok.errors[0]!.description })
          continue
        }
      }
      if (action === 'trash' && doc.deletedAt) {
        skipped.push({ id, code: 'Media.AlreadyTrashed', reason: 'Zaten çöp kutusunda.' })
        continue
      }
      if (action === 'restore' && !doc.deletedAt) {
        skipped.push({ id, code: 'Media.NotTrashed', reason: 'Çöp kutusunda değil.' })
        continue
      }
      // serverTrashTime (Media.ts) replaces the sent time with its own; any non-empty value means "to the trash".
      const data =
        action === 'trash'
          ? { deletedAt: SystemDateTimeProvider.utcNow().toISOString() }
          : action === 'restore'
            ? { deletedAt: null }
            : action === 'category'
              ? { category }
              : { status: action === 'hide' ? ('hidden' as const) : ('approved' as const) }
      try {
        await req.payload.update({ collection: 'media', id, data, locale: 'tr', depth: 0, overrideAccess: false, trash, req })
        done.push(id)
      } catch (e) {
        // Edge: the hooks throw Turkish public errors (e.g. the publish gate); anything else stays in the log.
        req.payload.logger.warn({ err: e, media: id, action, msg: 'media bulk: photo not updated' })
        const status = (e as { status?: number }).status
        failed.push({ id, message: status && status < 500 ? (e as Error).message : 'Kaydedilemedi. Tekrar deneyin.' })
      }
    }
    return Response.json({ done, skipped, failed })
  },
}
