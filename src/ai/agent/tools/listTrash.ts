import { tool } from 'ai'
import type { PayloadRequest } from 'payload'
import { z } from 'zod'

import { routing } from '@/i18n/routing'

import { readTool } from '../result'
import { DOC_FIELDS } from './getDoc'

const LIMIT = 50

/**
 * The only tool that shows the trash (#306): records of the agent-readable collections that have Payload's trash on
 * (today only media, #277), newest first, with when they were trashed.
 */
export const listTrashTool = (req: PayloadRequest) =>
  tool({
    description: 'Çöp kutusundaki kayıtları listele (en yeni önce): kimlik, Türkçe başlık ve çöpe atılma zamanı. Çöpteki kayıtlar başka araçta görünmez.',
    inputSchema: z.object({}),
    execute: () =>
      readTool(req.payload.logger, 'listTrash', async () => {
        const collections = req.payload.config.collections.filter((c) => c.trash && c.slug in DOC_FIELDS)
        const out: { collection: string; id: number | string; title: string; deletedAt: unknown }[] = []
        for (const c of collections) {
          const titleKey = c.admin.useAsTitle ?? 'id'
          const r = await req.payload.find({
            collection: c.slug as keyof typeof DOC_FIELDS,
            trash: true,
            where: { deletedAt: { exists: true } },
            sort: '-deletedAt',
            limit: LIMIT,
            depth: 0,
            locale: routing.defaultLocale,
            req,
            overrideAccess: false,
          })
          for (const d of r.docs as unknown as Record<string, unknown>[])
            out.push({ collection: c.slug, id: d.id as number, title: String(d[titleKey] ?? ''), deletedAt: d.deletedAt })
        }
        return { items: out }
      }),
  })
