import type { Endpoint } from 'payload'
import { SystemDateTimeProvider } from 'tsentials/time'

import { roleOf } from '@/access'
import { runPurgeTrash } from '@/jobs/purgeTrash'

const NO_STORE = { 'Cache-Control': 'private, no-store' }

/**
 * #292: POST /api/trash/empty = "Çöpü boşalt", admin only (decision 86). The purge job's path (media last, one doc per
 * transaction, delete hooks: tombstone, S3, CDN) over everything in the trash; live docs never match.
 */
export const trashEmptyEndpoint: Endpoint = {
  path: '/trash/empty',
  method: 'post',
  handler: async (req) => {
    if (roleOf(req.user) !== 'admin') return Response.json({ message: 'Çöpü yalnızca yönetici boşaltabilir.' }, { status: req.user ? 403 : 401, headers: NO_STORE })
    try {
      const deleted = await runPurgeTrash(req.payload, SystemDateTimeProvider, req, { deletedAt: { exists: true } })
      return Response.json({ deleted }, { headers: NO_STORE })
    } catch (e) {
      // Per-doc delete failures are caught in the job; this is a failed trash read.
      req.payload.logger.error({ msg: `trash/empty: ${e instanceof Error ? e.message : String(e)}` })
      return Response.json({ message: 'Çöp kutusu boşaltılamadı. Tekrar deneyin.' }, { status: 500, headers: NO_STORE })
    }
  },
}
