import type { Endpoint, PayloadRequest } from 'payload'

import { roleOf } from '@/access'
import { positiveId } from '@/ai/guard'
import { CMS_PAGES } from '@/lib/i18n/cms-pages'
import { isLegacyPageTarget } from '@/lib/legacy/resolve'
import type { PublishCollection } from '@/lib/publish/publishDoc'
import { moveToTrash } from '@/lib/trash/move'
import { restoreFromTrash } from '@/lib/trash/restore'
import { categoryTrashWarnings, pageTrashWarnings } from '@/lib/trash/warnings'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const fail = (status: number, message: string) => Response.json({ message }, { status, headers: NO_STORE })

export type Doc = { id: number; slug?: string | null }
type Options = {
  collection: PublishCollection
  /** Turkish noun for the messages ("Kategori bulunamadı…"). */
  label: string
  /** What the confirmation tells the editor before the doc goes to the trash (it does not block). */
  warnings?: (req: PayloadRequest, doc: Doc) => Promise<string[]>
}

/**
 * #281, #282: GET /api/<collection>/:id/trash = what the confirmation says first (warnings, nothing changes);
 * POST = to the trash through the column-only seam (decision 92), staff only. For collections with drafts, whose
 * Payload Delete stays admin-only (decision 93). #283: POST /api/<collection>/:id/restore = out of the trash, back to
 * the pre-trash state (the same seam in reverse), staff only.
 */
export function trashEndpoints({ collection, label, warnings = async () => [] }: Options): Endpoint[] {
  const notFound = () => fail(404, `${label} bulunamadı; silinmiş olabilir.`)
  /** Staff check, the doc and (unless `withWarnings` is off, as for a restore) what trashing it means; a Response when the request stops here. */
  async function load(req: PayloadRequest, withWarnings = true): Promise<{ id: number; warnings: string[] } | Response> {
    if (!req.user) return fail(401, 'Bu işlem için yönetim paneline giriş yapın.')
    if (!roleOf(req.user)) return fail(403, 'Bu işlem için yetkiniz yok.')
    const id = positiveId(req.routeParams?.id)
    const doc = id === undefined ? null : ((await req.payload.findByID({ collection, id, locale: 'tr', draft: true, trash: true, depth: 0, disableErrors: true, select: { slug: true }, req })) as Doc | null)
    if (!doc) return notFound()
    return { id: doc.id, warnings: withWarnings ? await warnings(req, doc) : [] }
  }
  return [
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
        const r = await moveToTrash({ req, collection, id: loaded.id })
        if (r.ok) return Response.json({ deletedAt: r.value.deletedAt, warnings: loaded.warnings }, { headers: NO_STORE })
        req.payload.logger.error({ collection, id: loaded.id, code: r.errors[0]?.code, msg: 'trash failed' })
        return r.errors[0]?.code === 'Trash.NotFound' ? notFound() : fail(500, `${label} çöp kutusuna taşınamadı. Tekrar deneyin.`)
      },
    },
    {
      path: '/:id/restore',
      method: 'post',
      handler: async (req) => {
        const loaded = await load(req, false)
        if (loaded instanceof Response) return loaded
        const r = await restoreFromTrash({ req, collection, id: loaded.id })
        if (r.ok) return Response.json({ restored: r.value.restored }, { headers: NO_STORE })
        req.payload.logger.error({ collection, id: loaded.id, code: r.errors[0]?.code, msg: 'restore failed' })
        return r.errors[0]?.code === 'Trash.NotFound' ? notFound() : fail(500, `${label} çöp kutusundan geri yüklenemedi. Tekrar deneyin.`)
      },
    },
  ]
}

/** What the trash confirmation warns about, per collection (#309: the agent's trash card shows the same). */
export const TRASH_WARNINGS: Partial<Record<PublishCollection, (req: PayloadRequest, doc: Doc) => Promise<string[]>>> = {
  // Every photo in it, approved or not: all of them lose their category when it is deleted for good.
  categories: async (req, doc) => {
    const photos = (await req.payload.count({ collection: 'media', where: { category: { equals: doc.id } }, req })).totalDocs
    return categoryTrashWarnings({ photos, legacyTarget: Boolean(doc.slug && isLegacyPageTarget(doc.slug)) })
  },
  /** Only a page a fixed route reads (CMS_PAGES) is on the site; of those, an old WP target gets the warning. */
  pages: async (_req, doc) => pageTrashWarnings({ legacyTarget: Boolean(doc.slug && Object.values<readonly string[]>(CMS_PAGES).flat().includes(doc.slug) && isLegacyPageTarget(doc.slug)) }),
}

export const categoryTrashEndpoints = trashEndpoints({ collection: 'categories', label: 'Kategori', warnings: TRASH_WARNINGS.categories })
export const pageTrashEndpoints = trashEndpoints({ collection: 'pages', label: 'Sayfa', warnings: TRASH_WARNINGS.pages })
