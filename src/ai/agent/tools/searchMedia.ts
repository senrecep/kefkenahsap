import { tool } from 'ai'
import type { PayloadRequest, Where } from 'payload'
import { z } from 'zod'

import { routing } from '@/i18n/routing'

import { readTool, truncate } from '../result'

export const SearchMediaInput = z.object({
  q: z.string().trim().min(1).max(100).optional().describe('Başlık, alt metin ya da açıklamada geçen kelime'),
  categoryId: z.number().int().positive().optional(),
  tagIds: z.array(z.number().int().positive()).max(10).optional(),
  status: z.enum(['pending', 'approved', 'hidden']).optional().describe('pending: onay bekliyor, approved: yayında, hidden: gizli'),
  uncategorized: z.boolean().optional().describe('Yalnızca kategorisi olmayanlar'),
  limit: z.number().int().min(1).max(24).default(12),
})

export function mediaWhere(i: Omit<Partial<z.infer<typeof SearchMediaInput>>, 'limit'>): Where {
  const and: Where[] = []
  if (i.q) and.push({ or: [{ title: { like: i.q } }, { alt: { like: i.q } }, { caption: { like: i.q } }] })
  if (i.categoryId) and.push({ category: { equals: i.categoryId } })
  if (i.uncategorized) and.push({ category: { exists: false } })
  if (i.tagIds?.length) and.push({ tags: { in: i.tagIds } })
  if (i.status) and.push({ status: { equals: i.status } })
  return { and }
}

export const shapeMedia = (d: Record<string, unknown>) => ({
  id: d.id,
  title: d.title ?? null,
  alt: d.alt ?? null,
  caption: typeof d.caption === 'string' ? truncate(d.caption, 200) : null,
  status: d.status,
  category: d.category ?? null,
  tags: d.tags ?? [],
  thumbnailURL: d.thumbnailURL ?? null,
})

/** Photos the signed-in user may see, newest first; the trash is left out (Payload's default; `listTrash` shows it). */
export const searchMediaTool = (req: PayloadRequest) =>
  tool({
    description: 'Fotoğrafları ara. Kimlik, Türkçe başlık/alt metin/açıklama, durum, kategori ve etiket kimlikleri ile küçük resim adresi döner.',
    inputSchema: SearchMediaInput,
    execute: ({ limit, ...filters }) =>
      readTool(req.payload.logger, 'searchMedia', async () => {
        const r = await req.payload.find({ collection: 'media', where: mediaWhere(filters), limit, sort: '-createdAt', depth: 0, locale: routing.defaultLocale, req, overrideAccess: false })
        return { total: r.totalDocs, items: r.docs.map((d) => shapeMedia(d as never)) }
      }),
  })
