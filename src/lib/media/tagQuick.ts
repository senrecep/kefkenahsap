import type { PayloadRequest } from 'payload'

import { routing, type Locale } from '@/i18n/routing'
import { slugify } from '@/lib/slug'

import { findSimilarTag, type NewTag } from './tagCreate'
import type { TagRef } from './taxonomy'

/**
 * #300 (decision 76): the existing tag with the same slug, or a new Turkish tag with the other-language names the user
 * confirmed (decision 91), written with the user's access. A name left empty here is filled by translateDoc
 * (decision 102); one the user confirmed is never overwritten. Shared by POST /api/tags/quick and the agent's createTag card
 * (#309). The caller owns the transaction (Tags has no drafts, so a half-made tag would be live) and maps Payload's
 * errors (tagSaveFailure).
 */
export async function findOrCreateTag(req: PayloadRequest, { name, axis, names }: Pick<NewTag, 'name' | 'axis' | 'names'>): Promise<{ tag: TagRef; created: boolean }> {
  const { payload } = req
  const all = await payload.find({ collection: 'tags', locale: routing.defaultLocale, depth: 0, pagination: false, select: { axis: true, slug: true, name: true }, req })
  const similar = findSimilarTag(
    name,
    all.docs.map((t) => ({ id: t.id, axis: t.axis, slug: t.slug ?? '', name: t.name })),
  )
  if (similar.hasValue) return { tag: similar.value, created: false }
  const doc = await payload.create({ collection: 'tags', locale: routing.defaultLocale, data: { name, axis }, depth: 0, overrideAccess: false, req })
  for (const [locale, value] of Object.entries(names)) {
    // The slug is passed explicitly: #293's slugFrom would give a generated slug a silent -2, but a name another tag
    // already has in this language must be refused (unique index → Tag.Clash), not become a second tag of that name.
    const slug = slugify(value, undefined, locale)
    await payload.update({ collection: 'tags', id: doc.id, locale: locale as Locale, data: { name: value, ...(slug.ok ? { slug: slug.value } : {}) }, depth: 0, overrideAccess: false, req })
  }
  return { tag: { id: doc.id, axis: doc.axis, slug: doc.slug ?? '', name: doc.name }, created: true }
}
