import type { Endpoint } from 'payload'

import { routing } from '@/i18n/routing'
import { isInternalToken } from '@/lib/http/basic-auth'
import { buildTombstones } from '@/lib/legacy/tombstones'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const galleryPaths = routing.pathnames['/galeri'] as Record<string, string>

/**
 * GET /api/media/tombstones (#279, trash-2 §5): what the proxy redirects old WP URLs and gallery pages of trashed (302)
 * and deleted (301) photos by. Internal only: the list names photos the editor took down, so without the shared
 * INTERNAL_API_TOKEN (or with none configured) it does not exist (404).
 */
export const tombstonesEndpoint: Endpoint = {
  path: '/tombstones',
  method: 'get',
  handler: async (req) => {
    if (!isInternalToken(req.headers.get('x-internal-token'), process.env.INTERNAL_API_TOKEN)) return Response.json({ message: 'Not found' }, { status: 404, headers: NO_STORE })
    const { payload } = req
    const photo = { seedKey: true, seoFilename: true, category: true } as const
    const [trashed, deleted, categories] = await Promise.all([
      payload.find({ collection: 'media', trash: true, where: { deletedAt: { exists: true } }, pagination: false, depth: 0, select: photo }),
      payload.find({ collection: 'legacy-tombstones', pagination: false, depth: 0, select: photo }),
      // Published, untrashed categories; a slug + name per locale decides where each one is live.
      payload.find({ collection: 'categories', locale: 'all', where: { _status: { equals: 'published' } }, pagination: false, depth: 0, select: { slug: true, name: true } }),
    ])
    // A deleted photo's gallery slug may be taken again; the page is the new photo's only once it is approved (public).
    const slugs = deleted.docs.map((d) => d.seoFilename).filter((s): s is string => Boolean(s))
    const live = slugs.length ? await payload.find({ collection: 'media', where: { seoFilename: { in: slugs }, status: { equals: 'approved' } }, pagination: false, depth: 0, select: { seoFilename: true } }) : { docs: [] }
    const num = (v: unknown) => (typeof v === 'number' ? v : null)
    const body = buildTombstones({
      trashed: trashed.docs.map((d) => ({ ...d, category: num(d.category) })),
      deleted: deleted.docs.map((d) => ({ ...d, category: num(d.category) })),
      categories: categories.docs as unknown as Parameters<typeof buildTombstones>[0]['categories'],
      liveSlugs: new Set(live.docs.map((d) => d.seoFilename!)),
      galleryPaths,
    })
    return Response.json(body, { headers: NO_STORE })
  },
}
