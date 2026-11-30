import { addDataAndFileToRequest, type Endpoint, type PayloadRequest } from 'payload'
import type { AppError } from 'tsentials/errors'

import { roleOf } from '@/access'
import { isJsonRequest, positiveId } from '@/ai/guard'
import { isHomeHeroPhoto, replaceHero } from '@/lib/home/heroSwap'
import { loadWhereUsed } from '@/lib/media/whereUsed'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const fail = (status: number, message: string) => Response.json({ message }, { status, headers: NO_STORE })
const STATUS: Partial<Record<AppError['type'], number>> = { Validation: 400, NotFound: 404, Conflict: 409 }
const failure = (errors: readonly AppError[]) => {
  const e = errors[0]!
  const status = STATUS[e.type] ?? 500
  // Unexpected errors were logged where they happened; their detail never reaches the client.
  return fail(status, status === 500 ? 'İşlem tamamlanamadı. Tekrar deneyin.' : e.description)
}

/** Staff check + the photo id from the path; a Response when the request stops here. */
function gate(req: PayloadRequest): number | Response {
  if (!req.user) return fail(401, 'Bu işlem için yönetim paneline giriş yapın.')
  if (!roleOf(req.user)) return fail(403, 'Bu işlem için yetkiniz yok.')
  return positiveId(req.routeParams?.id) ?? fail(404, 'Fotoğraf bulunamadı; silinmiş olabilir.')
}

/**
 * GET /api/media/:id/where-used (#278, decision 70), staff only: `{ uses: MediaUse[], hero }`, drafts and every language
 * included. `hero` (#286): the homepage hero photo, which the trash refuses until a new one is picked (keepHeroPhoto).
 */
export const mediaWhereUsedEndpoint: Endpoint = {
  path: '/:id/where-used',
  method: 'get',
  handler: async (req) => {
    const id = gate(req)
    if (id instanceof Response) return id
    return loadWhereUsed(req.payload, id)
      .andThen((uses) => isHomeHeroPhoto(req.payload, id).map((hero) => ({ uses, hero })))
      .match((r) => Response.json(r, { headers: NO_STORE }), failure)
  },
}

/** POST /api/media/:id/replace-hero { newMediaId } (#278, decisions 70/91), staff only: swap and publish the hero photo. */
export const mediaReplaceHeroEndpoint: Endpoint = {
  path: '/:id/replace-hero',
  method: 'post',
  handler: async (req) => {
    const id = gate(req)
    if (id instanceof Response) return id
    if (!isJsonRequest(req.headers)) return fail(415, 'Geçersiz istek.')
    await addDataAndFileToRequest(req)
    const newMediaId = positiveId((req.data as { newMediaId?: unknown } | undefined)?.newMediaId)
    if (newMediaId === undefined) return fail(400, 'Yeni fotoğraf seçin.')
    return replaceHero({ req, mediaId: id, newMediaId }).match((r) => Response.json(r, { headers: NO_STORE }), failure)
  },
}
