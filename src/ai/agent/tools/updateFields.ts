import { convertMarkdownToLexical, editorConfigFactory, HeadingFeature } from '@payloadcms/richtext-lexical'
import { tool } from 'ai'
import type { PayloadRequest } from 'payload'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'
import { z } from 'zod'

import { roleOf } from '@/access'
import { cleanBodyMarkdown } from '@/ai/wizard/guide'
import { routing } from '@/i18n/routing'

import { allowWrite, DRAFT_COLLECTIONS } from '../allowlist'
import { formLink } from '../links'
import type { CardContext } from './cards'
import { writeTool } from './write'

export const UpdateFieldsInput = z.object({
  collection: z.enum(DRAFT_COLLECTIONS as [(typeof DRAFT_COLLECTIONS)[number], ...(typeof DRAFT_COLLECTIONS)[number][]]),
  id: z.number().int().positive(),
  fields: z.record(z.string(), z.unknown()),
})

// Rich text comes from the model as Markdown. No images or links (cleanBodyMarkdown); a project story stays
// paragraphs and lists (karar 23), the other bodies may have h2/h3 headings (the page has its own H1, like guides).
const RICH_TEXT = new Set(['body', 'story'])
const BODY_FEATURES = new Set(['paragraph', 'bold', 'italic', 'unorderedList', 'orderedList'])
const STORY_FEATURES = new Set(['paragraph', 'bold', 'italic', 'unorderedList', 'orderedList'])
const PHOTO_FIELDS = new Set(['cover', 'gallery'])

const photoIds = (v: unknown): number[] | undefined =>
  v === null ? [] : typeof v === 'number' ? [v] : Array.isArray(v) && v.every((x) => typeof x === 'number') ? (v as number[]) : undefined

/** Payload's refusal of the write, in Turkish; exception text never reaches the model. */
function writeError(e: unknown) {
  const status = (e as { status?: number } | null)?.status
  if (status === 404) return Err.notFound('Agent.DocNotFound', 'Kayıt bulunamadı.')
  if (status === 403) return Err.forbidden('Agent.WriteForbidden', 'Bu kaydı değiştirme yetkiniz yok.')
  if (status === 400) return Err.validation('Agent.WriteInvalid', 'Bazı alanlar geçersiz olduğu için kayıt değişmedi.')
  return Err.unexpected('Agent.ToolFailed', String((e as Error)?.message ?? e).slice(0, 300))
}

/**
 * updateFields (#308): a Turkish **draft** of a drafts collection, as the signed-in person (`overrideAccess: false`),
 * allow-listed fields only (#307). `_status` never gets through, so it cannot publish; media, tags and references
 * (no drafts, a write is live) are refused here and go through a card instead. Photos must be approved and out of the
 * trash (PLAN §15.3). The model is told what was kept and what was dropped.
 */
export async function updateFields(req: PayloadRequest, input: { collection: string; id: number; fields: Record<string, unknown> }) {
  const allowed = allowWrite(input.collection, input.fields ?? {})
  if (!allowed.ok) return { hata: 'Bu kayıt türü asistana kapalı.' }
  if (allowed.value.rule !== 'draft') return { hata: 'Bu kayıt türünü yalnızca onay kartıyla değiştirebilirim.' }
  if (!roleOf(req.user)) return { hata: 'Bu işlem için yönetim paneline giriş yapın.' }
  const collection = input.collection as (typeof DRAFT_COLLECTIONS)[number]
  const data: Record<string, unknown> = {}
  const dropped = [...allowed.value.dropped]

  // The share image inside `seo` (categories, guides, pages) is a photo too.
  const seo = allowed.value.data.seo as Record<string, unknown> | undefined
  const ogImage = seo && typeof seo === 'object' && 'ogImage' in seo ? (photoIds(seo.ogImage) ?? [-1]) : []
  const wanted = [...Object.entries(allowed.value.data).flatMap(([k, v]) => (PHOTO_FIELDS.has(k) ? (photoIds(v) ?? [-1]) : [])), ...ogImage]
  const approved = wanted.length
    ? new Set((await req.payload.find({ collection: 'media', where: { and: [{ id: { in: wanted } }, { status: { equals: 'approved' } }] }, depth: 0, pagination: false, select: {}, req, overrideAccess: false })).docs.map((m) => m.id))
    : new Set<number>()

  for (const [k, v] of Object.entries(allowed.value.data)) {
    if (PHOTO_FIELDS.has(k)) {
      const ids = photoIds(v)
      if (ids && ids.every((id) => approved.has(id))) data[k] = v
      else dropped.push(k)
    } else if (k === 'seo' && ogImage.length && !ogImage.every((id) => approved.has(id))) {
      const { ogImage: _, ...rest } = seo!
      dropped.push('seo.ogImage')
      if (Object.keys(rest).length) data[k] = rest
    } else if (RICH_TEXT.has(k)) {
      if (typeof v !== 'string') {
        dropped.push(k)
        continue
      }
      const features = k === 'story' ? STORY_FEATURES : BODY_FEATURES
      const editorConfig = await editorConfigFactory.fromFeatures({
        config: req.payload.config,
        features: ({ defaultFeatures }) => [...defaultFeatures.filter((f) => features.has(f.key)), ...(k === 'story' ? [] : [HeadingFeature({ enabledHeadingSizes: ['h2', 'h3'] })])],
      })
      data[k] = convertMarkdownToLexical({ editorConfig, markdown: cleanBodyMarkdown(v, new Set()) })
    } else data[k] = v
  }

  const kept = Object.keys(data)
  // #282's update access (staffUpdatesUntrashed) is a where-policy: Payload answers a missing or trashed id with 403, not 404.
  const exists = await req.payload.findByID({ collection, id: input.id, draft: true, depth: 0, select: {}, disableErrors: true, req, overrideAccess: false })
  if (!exists) return { hata: 'Kayıt bulunamadı.' }
  if (kept.length) {
    // draft: true and no `_status` in the data, so this write cannot publish (karar 22).
    const written = await Result.tryAsync(
      () => req.payload.update({ collection, id: input.id, locale: routing.defaultLocale, draft: true, depth: 0, data: data as never, req, overrideAccess: false }),
      writeError,
    )
    if (!written.ok) {
      const err = written.errors[0]!
      // Unexpected: writeTool logs it and answers with its fixed note.
      if (err.type === 'Unexpected') throw new Error(err.description)
      return { hata: err.description }
    }
  }
  return { collection, id: input.id, kept, dropped, form: formLink(collection, input.id, req.payload.config.routes.admin) }
}

export const updateFieldsTool = (req: PayloadRequest, ctx: CardContext = {}) =>
  tool({
    description:
      'Proje, rehber, sayfa ya da kategori kaydının izin verilen alanlarını taslak olarak güncelle (Türkçe). Zengin metin alanlarına (body, story) Markdown yaz. Yayınlamaz; adres (slug), fiyat ve yayın durumu yazılmaz. Sonuçta yazılan ve düşen alanlar ile "form" bağlantısı döner.',
    inputSchema: UpdateFieldsInput,
    execute: (input) => writeTool(req, ctx, 'updateFields', input, () => updateFields(req, input)),
  })
