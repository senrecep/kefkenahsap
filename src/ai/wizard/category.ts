// Kategori metni sihirbazı (#302): pure rules kept apart from Payload.
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'

import { positiveId } from '@/ai/guard'
import { cleanBodyMarkdown } from './guide'
import { wizardNotes } from './runs'

export type CategoryRunInput = { categoryId: number; notes: string[] }
/** What the job keeps on the run until "Taslağı kaydet": the cleaned model output, body already Lexical. */
export type CategoryRunOutput = { shortDesc: string; body: unknown; faq: { q: string; a: string }[] }

/** POST /api/ai/runs body for a category text: the category and optional notes. */
export function parseCategoryRunInput(body: unknown): Result<CategoryRunInput> {
  const b = (body ?? {}) as { categoryId?: unknown; notes?: unknown }
  const categoryId = positiveId(b.categoryId)
  if (categoryId === undefined) return Result.failure(Err.validation('Wizard.CategoryRequired', 'categoryId missing'))
  const notes = wizardNotes(b.notes)
  return notes.ok ? Result.success({ categoryId, notes: notes.value }) : Result.failure(notes.errors[0]!)
}

/** Body Markdown the category editor can take: no image (empty allow list), no link, no table row. */
export const cleanCategoryMarkdown = (md: string) =>
  cleanBodyMarkdown(md, new Set())
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('|'))
    .join('\n')

/** The category draft, field by field: priceGuide, claims and `_status` can never come through (karar 34, karar 22). */
export const categoryDraftData = (o: CategoryRunOutput) => ({ shortDesc: o.shortDesc, body: o.body, faq: o.faq.map(({ q, a }) => ({ q, a })) })
