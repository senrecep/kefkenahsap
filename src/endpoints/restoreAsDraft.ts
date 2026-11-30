import { restoreVersionOperation, type CollectionSlug, type Endpoint } from 'payload'

/**
 * Shadows Payload's `POST /api/<collection>/versions/:id` (custom endpoints are matched before the built-in ones): a
 * restore is always saved as a draft whatever `?draft=` says, so the published record changes only when someone
 * publishes (decision 81). Uses the operation, not `payload.restoreVersion`: the Local API drops `draft` (payload 3.90).
 * Errors (not found, forbidden) are thrown and mapped by Payload's REST router. Unlike the default handler it skips
 * `populate` (depth 0) and `headersWithCors`, which is a no-op here: payload.config sets no `cors`.
 */
export const restoreAsDraftEndpoint = (collection: CollectionSlug): Endpoint => ({
  path: '/versions/:id',
  method: 'post',
  handler: async (req) => {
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
