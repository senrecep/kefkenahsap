import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'

import { idOf } from '@/lib/media/taxonomy'

type Block = { blockType?: unknown } & Record<string, unknown>
// Decision 91: only these block a trash; slides drop a missing photo (heroSlides) and are only listed by whereUsed.
const HERO_FIELDS = ['image', 'mobileImage'] as const

/** The photos the homepage hero shows as its main picture (decision 70): image and mobileImage of every hero block. */
export function heroPhotoIds(layout: readonly Block[] | null | undefined): number[] {
  return (layout ?? []).filter((b) => b.blockType === 'hero').flatMap((b) => HERO_FIELDS.map((f) => idOf(b[f])).filter((id): id is number => id !== undefined))
}

/**
 * Decision 70/91: put `newId` where `oldId` is the hero's image or mobileImage. Every other field and block, and every
 * block id (the per-language texts Payload keys by them), stays as it is.
 */
export function swapHero(layout: readonly Block[], oldId: number, newId: number): Result<{ layout: Block[]; fields: string[] }> {
  const fields = new Set<string>()
  const next = layout.map((b) => {
    if (b.blockType !== 'hero') return b
    const swapped = { ...b }
    for (const f of HERO_FIELDS)
      if (idOf(b[f]) === oldId) {
        swapped[f] = newId
        fields.add(f)
      }
    return swapped
  })
  return fields.size ? Result.success({ layout: next, fields: [...fields] }) : Result.failure(Err.validation('Hero.NotHero', 'Bu fotoğraf ana sayfa fotoğrafı değil.'))
}
