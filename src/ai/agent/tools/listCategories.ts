import { tool } from 'ai'
import type { PayloadRequest } from 'payload'
import { z } from 'zod'

import { routing } from '@/i18n/routing'

import { readTool } from '../result'

/** Every category (latest draft, Turkish), in the site's order; trashed ones are left out. */
export const listCategoriesTool = (req: PayloadRequest) =>
  tool({
    description: 'Kategorileri listele: kimlik, Türkçe ad, adres (slug) ve yayın durumu.',
    inputSchema: z.object({}),
    execute: () =>
      readTool(req.payload.logger, 'listCategories', async () => {
        const r = await req.payload.find({ collection: 'categories', pagination: false, sort: '_order', depth: 0, draft: true, locale: routing.defaultLocale, select: { name: true, slug: true, _status: true }, req, overrideAccess: false })
        return { items: r.docs.map((d) => ({ id: d.id, name: d.name, slug: d.slug, status: d._status })) }
      }),
  })
