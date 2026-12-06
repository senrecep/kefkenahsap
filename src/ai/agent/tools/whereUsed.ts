import { tool } from 'ai'
import type { PayloadRequest } from 'payload'
import { z } from 'zod'

import { loadWhereUsed } from '@/lib/media/whereUsed'

import { readTool } from '../result'

/** #278's where-used list, read as the signed-in user; a photo in the trash is not found. */
export const whereUsedTool = (req: PayloadRequest) =>
  tool({
    description: 'Bir fotoğrafın kullanıldığı yerleri listele (proje, kategori, rehber, sayfa, ana sayfa; taslaklar ve tüm diller dahil).',
    inputSchema: z.object({ mediaId: z.number().int().positive() }),
    execute: ({ mediaId }) =>
      readTool(req.payload.logger, 'whereUsed', async () => {
        const r = await loadWhereUsed(req.payload, mediaId, { req })
        if (r.ok) return { mediaId, uses: r.value }
        // Unexpected failures were logged by loadWhereUsed.
        return { hata: r.errors[0]?.code === 'Media.NotFound' ? 'Fotoğraf bulunamadı.' : 'Bu bilgi şu an okunamadı.' }
      }),
  })
