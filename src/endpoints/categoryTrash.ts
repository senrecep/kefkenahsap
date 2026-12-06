import type { Endpoint, PayloadRequest } from 'payload'

import { roleOf } from '@/access'
import { positiveId } from '@/ai/guard'
import { isLegacyPageTarget } from '@/lib/legacy/resolve'
import { moveToTrash } from '@/lib/trash/move'
import { categoryTrashWarnings } from '@/lib/trash/warnings'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const fail = (status: number, message: string) => Response.json({ message }, { status, headers: NO_STORE })

/** Staff check, the category and what trashing it means; a Response when the request stops here. */
async function load(req: PayloadRequest): Promise<{ id: number; warnings: string[] } | Response> {
  if (!req.user) return fail(401, 'Bu işlem için yönetim paneline giriş yapın.')
  if (!roleOf(req.user)) return fail(403, 'Bu işlem için yetkiniz yok.')
  const id = positiveId(req.routeParams?.id)
  const doc = id === undefined ? null : await req.payload.findByID({ collection: 'categories', id, locale: 'tr', draft: true, depth: 0, disableErrors: true, select: { slug: true }, req })
  if (!doc) return fail(404, 'Kategori bulunamadı; silinmiş olabilir.')
  // Every photo in it, approved or not: all of them lose their category when it is deleted for good.
  const photos = (await req.payload.count({ collection: 'media', where: { category: { equals: doc.id } }, req })).totalDocs
  return { id: doc.id, warnings: categoryTrashWarnings({ photos, legacyTarget: Boolean(doc.slug && isLegacyPageTarget(doc.slug)) }) }
}

/**
 * #281: GET /api/categories/:id/trash = what the confirmation says first (warnings, nothing changes);
 * POST = to the trash through the column-only seam (decision 92), staff only. Payload's own Delete stays admin-only on
 * categories (decision 93).
 */
export const categoryTrashEndpoints: Endpoint[] = [
  {
    path: '/:id/trash',
    method: 'get',
    handler: async (req) => {
      const loaded = await load(req)
      return loaded instanceof Response ? loaded : Response.json({ warnings: loaded.warnings }, { headers: NO_STORE })
    },
  },
  {
    path: '/:id/trash',
    method: 'post',
    handler: async (req) => {
      const loaded = await load(req)
      if (loaded instanceof Response) return loaded
      const r = await moveToTrash({ req, collection: 'categories', id: loaded.id, revalidate: ['media'] })
      if (r.ok) return Response.json({ deletedAt: r.value.deletedAt, warnings: loaded.warnings }, { headers: NO_STORE })
      req.payload.logger.error({ id: loaded.id, code: r.errors[0]?.code, msg: 'category trash failed' })
      return r.errors[0]?.code === 'Trash.NotFound' ? fail(404, 'Kategori bulunamadı; silinmiş olabilir.') : fail(500, 'Kategori çöp kutusuna taşınamadı. Tekrar deneyin.')
    },
  },
]
