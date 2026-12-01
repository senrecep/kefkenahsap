import { restoreVersionOperation, type CollectionSlug, type Endpoint } from 'payload'

import { editorPublishesDefaultLocaleOnly } from '@/access/publish'

/**
 * Shadows Payload's `POST /api/<collection>/versions/:id` (custom endpoints are matched before the built-in ones): a
 * restore is always saved as a draft whatever `?draft=` says, so the published record changes only when someone
 * publishes (decision 81). Uses the operation, not `payload.restoreVersion`: the Local API drops `draft` (payload 3.90).
 * Errors (not found, forbidden) are thrown and mapped by Payload's REST router. Unlike the default handler it skips
 * `populate` (depth 0) and `headersWithCors`, which is a no-op here: payload.config sets no `cors`.
 * #265 still holds: an editor's restore that does not ask for a draft is 403, as without this endpoint (decision 72).
 */
export const restoreAsDraftEndpoint = (collection: CollectionSlug): Endpoint => ({
  path: '/versions/:id',
  method: 'post',
  handler: async (req) => {
    // Run the publish guard on what the caller asked for; the operation below always passes it (draft: true).
    editorPublishesDefaultLocaleOnly({ args: { req, draft: req.query?.draft === 'true' }, operation: 'restoreVersion' } as never)
    const doc = await restoreVersionOperation({
      collection: req.payload.collections[collection],
      id: String(req.routeParams?.id ?? ''),
      draft: true,
      depth: 0,
      overrideAccess: false,
      req,
    })
    // The admin's Restore control toasts `message`; say it is a draft so the editor knows to publish.
    return Response.json({ ...doc, message: "Sürüm taslak olarak geri yüklendi; yayınlamak için Yayınla'ya basın." })
  },
})
