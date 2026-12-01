// Fotoğraflardan proje (#299): pure rules for the run input and the draft, kept apart from Payload.
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'

import { MAX_NOTES_CHARS } from '@/ai/draft/draft'
import { positiveId } from '@/ai/guard'
import type { DraftProject } from '@/ai/prompts/draftProject'
import { MAX_WIZARD_PHOTOS } from '@/ai/wizard/runs'
import type { ProjectFactData } from './sourceMatch'

export type ProjectRunInput = { narration: string; mediaIds: number[] }

/** Karar 91: the model sees at most this many of the picked photos (a limited exception to karar 58). */
export const MAX_VISION_PHOTOS = 6

/** POST /api/ai/runs body for a project: a short narration (dictation is fine) and the picked photos, in picked order. */
export function parseProjectRunInput(body: unknown): Result<ProjectRunInput> {
  const b = (body ?? {}) as { narration?: unknown; mediaIds?: unknown }
  const narration = typeof b.narration === 'string' ? b.narration.trim() : ''
  if (!narration) return Result.failure(Err.validation('Wizard.NarrationRequired', 'narration is empty'))
  if (narration.length > MAX_NOTES_CHARS) return Result.failure(Err.validation('Wizard.NarrationTooLong', `narration over ${MAX_NOTES_CHARS}`))
  if (!Array.isArray(b.mediaIds) || !b.mediaIds.length) return Result.failure(Err.validation('Wizard.PhotosRequired', 'no photos'))
  const ids = b.mediaIds.map(positiveId)
  if (ids.length > MAX_WIZARD_PHOTOS || ids.some((id) => id === undefined) || new Set(ids).size !== ids.length)
    return Result.failure(Err.validation('Wizard.BadRequest', 'bad mediaIds'))
  return Result.success({ narration, mediaIds: ids as number[] })
}

export const visionIds = (picked: number[]) => picked.slice(0, MAX_VISION_PHOTOS)

type Rel = number | { id: number } | null | undefined
const relId = (r: Rel) => (typeof r === 'object' && r ? r.id : r) ?? undefined

/** Categories from `media.category`, tags from the union of `media.tags`: deduped, in picked order. */
export function projectLinks(media: { category?: Rel; tags?: Rel[] | null }[]) {
  const uniq = (ids: (number | undefined)[]) => [...new Set(ids.filter((id): id is number => id !== undefined))]
  return { categories: uniq(media.map((m) => relId(m.category))), tags: uniq(media.flatMap((m) => (m.tags ?? []).map(relId))) }
}

/**
 * Project create data, field by field: künye only from checkFacts, nothing else the model returns (`_status`, a
 * testimonial, a price) gets through. The gallery is the picked order; a cover outside it falls back to the first.
 */
export function projectDraftData(
  output: Pick<DraftProject, 'title' | 'coverMediaId'>,
  a: { slug: string; story: unknown; gallery: number[]; links: { categories: number[]; tags: number[] }; facts: ProjectFactData },
) {
  const cover = output.coverMediaId !== null && a.gallery.includes(output.coverMediaId) ? output.coverMediaId : a.gallery[0]
  return {
    title: output.title,
    slug: a.slug,
    story: a.story,
    ...(cover !== undefined ? { cover } : {}),
    gallery: a.gallery,
    categories: a.links.categories,
    tags: a.links.tags,
    ...a.facts,
  }
}
