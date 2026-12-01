import { tool } from 'ai'
import type { PayloadRequest } from 'payload'
import { z } from 'zod'

import { routing } from '@/i18n/routing'

import { pickFields, readTool } from '../result'

/**
 * What the agent may read, per collection (#306). Regions are not opened to AI (decision 91); users, leads, e-mails,
 * settings and AI usage are never listed. Price guides stay out: a price never comes from AI (decision 34).
 */
export const DOC_FIELDS = {
  projects: ['id', 'title', 'slug', '_status', 'featured', 'story', 'cover', 'gallery', 'categories', 'tags', 'city', 'district', 'year', 'areaValue', 'areaUnit', 'duration', 'woodSpecies', 'finish', 'reference', 'updatedAt'],
  guides: ['id', 'title', 'slug', '_status', 'excerpt', 'body', 'faq', 'cover', 'relatedCategories', 'updatedAt'],
  pages: ['id', 'title', 'slug', '_status', 'body', 'updatedAt'],
  categories: ['id', 'name', 'slug', '_status', 'shortDesc', 'body', 'faq', 'cover', 'updatedAt'],
  references: ['id', 'name', 'location', 'logo', 'updatedAt'],
  tags: ['id', 'name', 'slug', 'axis', 'description'],
  media: ['id', 'title', 'alt', 'caption', 'status', 'category', 'tags', 'project', 'featured', 'capturedAt', 'thumbnailURL'],
} as const
type DocCollection = keyof typeof DOC_FIELDS

export const GetDocInput = z.object({
  collection: z.enum(Object.keys(DOC_FIELDS) as [DocCollection, ...DocCollection[]]),
  id: z.number().int().positive(),
})

/** One record's allowed fields, in Turkish, its latest draft; a trashed record is not found (`listTrash` shows it). */
export const getDocTool = (req: PayloadRequest) =>
  tool({
    description: 'Bir kaydın izin verilen alanlarını oku (Türkçe, en son taslak). Zengin metin düz metin olarak, kısaltılmış döner.',
    inputSchema: GetDocInput,
    execute: ({ collection, id }) =>
      readTool(req.payload.logger, 'getDoc', async () => {
        const doc = await req.payload.findByID({ collection, id, depth: 0, draft: true, locale: routing.defaultLocale, disableErrors: true, req, overrideAccess: false })
        return doc ? { collection, ...pickFields(doc as never, DOC_FIELDS[collection]) } : { hata: 'Kayıt bulunamadı.' }
      }),
  })
