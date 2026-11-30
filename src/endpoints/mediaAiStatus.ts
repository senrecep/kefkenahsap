import type { Endpoint } from 'payload'

import { roleOf } from '@/access'
import { positiveId } from '@/ai/guard'
import { queuedTagJobs } from '@/ai/tagMedia'
import { routing } from '@/i18n/routing'
import { kickJobs } from '@/jobs/kick'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
/** More than a Fotoğraflar screen ever waits on at once; the client asks only for its busy cards. */
const MAX_IDS = 200

/**
 * GET /api/media/ai-status?ids=1,2 (#287): Fotoğraflar polls this while a card says "Yapay zekâ hazırlıyor". Staff only,
 * gated here (payload-jobs access defaults are not relied on). Returns the asked photos (depth 0, default locale) and
 * whether a tagImage job is still queued for each; the card derives its badge from both (mediaBadge). A queued job means
 * the photo's save has committed, so this is also the post-upload kick: the job runs now instead of on the next tick.
 */
export const mediaAiStatusEndpoint: Endpoint = {
  path: '/ai-status',
  method: 'get',
  handler: async (req) => {
    if (!roleOf(req.user)) return Response.json({ message: 'Bu işlem için yetkiniz yok.' }, { status: 403, headers: NO_STORE })
    const raw = req.searchParams.get('ids') ?? ''
    const ids = [...new Set(raw.split(',').map(positiveId))].filter((id): id is number => id !== undefined).slice(0, MAX_IDS)
    if (!ids.length) return Response.json({ docs: [] }, { headers: NO_STORE })
    const [{ docs }, queued] = await Promise.all([
      req.payload.find({ collection: 'media', where: { id: { in: ids } }, locale: routing.defaultLocale, depth: 0, pagination: false, overrideAccess: false, req }),
      queuedTagJobs(req.payload, req, ids),
    ])
    if (queued.size) kickJobs()
    return Response.json({ docs: docs.map((d) => ({ ...d, jobQueued: queued.has(String(d.id)) })) }, { headers: NO_STORE })
  },
}
