import { Err } from 'tsentials/errors'
import { Maybe } from 'tsentials/maybe'
import { Result } from 'tsentials/result'

import { routing, type Locale } from '@/i18n/routing'
import { slugify } from '@/lib/slug'

import { suggestedTagNames, tagIdsToAdd, withAxis, type Axis, type TagRef } from './taxonomy'

// #300 (decision 76): the editor creates tags inline, from the AI's suggestion or by hand. Pure rules, client-safe.

const AXES: readonly Axis[] = ['type', 'wood', 'setting', 'finish', 'stage']
export const TAG_NAME_MAX = 60
const slugOf = (name: string) => {
  const r = slugify(name)
  return r.ok ? r.value : ''
}

/**
 * The existing tag a new name would duplicate: the same slug (the collection's unique key) as the tag's stored slug or
 * its name's, on any axis. Case and Turkish letters do not matter (BAHÇE = bahce, IŞIK = ışık).
 */
export function findSimilarTag(name: string, tags: readonly TagRef[]): Maybe<TagRef> {
  const slug = slugOf(name)
  return Maybe.from(slug ? tags.find((t) => t.slug === slug || slugOf(t.name) === slug) : undefined)
}

export type TagChip = { axis: Axis; name: string; existing?: TagRef }

/**
 * The tagImage suggestion's names that "Onayla" cannot attach (no tag of that name): a "+ Oluştur" chip each, or the
 * similar existing tag to add instead. Stage values are fixed English words mapped to seeded tags, never new tags.
 * `current` is the photo's ticked tags: a single-value axis it already has, or a similar tag it has, gets no chip.
 */
export function suggestedTagChips(suggestion: unknown, tags: TagRef[], current: number[]): TagChip[] {
  const meta = suggestedTagNames(suggestion)
  if (!meta) return []
  const seen = new Set<string>()
  const chips: TagChip[] = []
  for (const entry of tagIdsToAdd({}, meta, tags, withAxis(current, tags)).unmapped) {
    const at = entry.indexOf(':')
    const axis = entry.slice(0, at) as Axis
    const name = entry.slice(at + 1).trim()
    const slug = slugOf(name)
    if (axis === 'stage' || !slug || seen.has(slug)) continue
    seen.add(slug)
    const existing = findSimilarTag(name, tags)
    if (!existing.hasValue) chips.push({ axis, name })
    else if (!current.includes(existing.value.id)) chips.push({ axis, name, existing: existing.value })
  }
  return chips
}

export type NewTag = { name: string; axis: Axis; names: Partial<Record<Locale, string>>; mediaId?: number }

/** The other languages a tag name can be written in at creation (decision 91): every site locale but the default. */
export const OTHER_LOCALES = routing.locales.filter((l) => l !== routing.defaultLocale)

/** POST /api/tags/quick body → new tag. The Turkish name is required; other-language names only as the user confirmed them. */
export function parseNewTag(body: unknown): Result<NewTag> {
  const { name, axis, names, mediaId } = (body ?? {}) as { name?: unknown; axis?: unknown; names?: unknown; mediaId?: unknown }
  const trName = typeof name === 'string' ? name.trim() : ''
  if (!slugOf(trName)) return Result.failure(Err.validation('Tag.NameRequired', 'Etiketin adını yazın.'))
  if (trName.length > TAG_NAME_MAX) return Result.failure(Err.validation('Tag.NameTooLong', `Etiket adı en fazla ${TAG_NAME_MAX} harf olabilir.`))
  if (!AXES.includes(axis as Axis)) return Result.failure(Err.validation('Tag.BadAxis', 'Etiketin türünü seçin.'))
  const other: Partial<Record<Locale, string>> = {}
  for (const [locale, value] of Object.entries(names && typeof names === 'object' ? names : {})) {
    if (!OTHER_LOCALES.includes(locale as Locale) || typeof value !== 'string' || value.length > TAG_NAME_MAX)
      return Result.failure(Err.validation('Tag.BadLocale', 'Diğer dillerdeki ad geçersiz.'))
    if (value.trim()) other[locale as Locale] = value.trim()
  }
  if (mediaId === undefined) return Result.success({ name: trName, axis: axis as Axis, names: other })
  const id = typeof mediaId === 'number' ? mediaId : typeof mediaId === 'string' && /^[1-9]\d*$/.test(mediaId) ? Number(mediaId) : NaN
  if (!Number.isSafeInteger(id) || id <= 0) return Result.failure(Err.validation('Tag.BadMedia', 'Geçersiz fotoğraf numarası.'))
  return Result.success({ name: trName, axis: axis as Axis, names: other, mediaId: id })
}
