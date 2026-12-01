import { tool } from 'ai'
import type { PayloadRequest } from 'payload'
import { z } from 'zod'

import { routing } from '@/i18n/routing'

import { readTool } from '../result'

/** Tags (Turkish names), optionally of one axis; trashed ones are left out. */
export const listTagsTool = (req: PayloadRequest) =>
  tool({
    description: 'Etiketleri listele: kimlik, Türkçe ad ve eksen (type: ürün türü, wood: ahşap türü, setting: mekan, finish: renk/finish, stage: aşama).',
    inputSchema: z.object({ axis: z.enum(['type', 'wood', 'setting', 'finish', 'stage']).optional() }),
    execute: ({ axis }) =>
      readTool(req.payload.logger, 'listTags', async () => {
        const r = await req.payload.find({
          collection: 'tags',
          where: axis ? { axis: { equals: axis } } : {},
          pagination: false,
          sort: 'name',
          depth: 0,
          locale: routing.defaultLocale,
          select: { name: true, axis: true },
          req,
          overrideAccess: false,
        })
        return { items: r.docs.map((d) => ({ id: d.id, name: d.name, axis: d.axis })) }
      }),
  })
