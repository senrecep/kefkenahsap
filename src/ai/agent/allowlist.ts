import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'

import type { Category, Guide, Media, Page, Project, Reference, Tag } from '@/payload-types'

/**
 * How the agent may write a collection (#307). `draft`: the collection has drafts, so a write lands as a draft and is
 * free. `card`: no drafts (a write is live and unversioned), so only the LLM-less confirm endpoint writes it, after
 * "Evet" (PLAN §15). Everything else is `never`: regions (decision 91), users, settings, leads, lead photos, e-mails,
 * redirects, AI usage and any unknown slug.
 */
export type WriteRule = 'draft' | 'card' | 'never'

/** Dropped from every write whatever the lists below say: publish state, trash, prices (decision 34), claims. */
export const ALWAYS_DROPPED = ['_status', 'deletedAt', 'priceGuide', 'testimonial'] as const

// Content fields only. Out on purpose: slug (URLs), featured, approval/consent flags, regions, AI bookkeeping,
// project facts (year, area, duration: PLAN §15.3, AI never supplies them) and join fields (virtual, read-only).
const WRITE = {
  projects: {
    rule: 'draft',
    fields: ['title', 'story', 'cover', 'gallery', 'categories', 'tags', 'city', 'district', 'woodSpecies', 'finish'] satisfies (keyof Project)[],
  },
  guides: { rule: 'draft', fields: ['title', 'excerpt', 'body', 'faq', 'cover', 'relatedCategories', 'seo'] satisfies (keyof Guide)[] },
  pages: { rule: 'draft', fields: ['title', 'body', 'seo'] satisfies (keyof Page)[] },
  categories: { rule: 'draft', fields: ['name', 'shortDesc', 'body', 'faq', 'cover', 'seo'] satisfies (keyof Category)[] },
  media: { rule: 'card', fields: ['title', 'alt', 'caption', 'category', 'tags', 'project'] satisfies (keyof Media)[] },
  tags: { rule: 'card', fields: ['name', 'axis', 'description'] satisfies (keyof Tag)[] },
  references: { rule: 'card', fields: ['name', 'location', 'logo'] satisfies (keyof Reference)[] },
} as const satisfies Record<string, { rule: Exclude<WriteRule, 'never'>; fields: readonly string[] }>

type DraftCollection = { [K in keyof typeof WRITE]: (typeof WRITE)[K]['rule'] extends 'draft' ? K : never }[keyof typeof WRITE]
/** The collections an agent write may land in freely, as drafts (#308 `updateFields`). */
export const DRAFT_COLLECTIONS = (Object.keys(WRITE) as (keyof typeof WRITE)[]).filter((c): c is DraftCollection => WRITE[c].rule === 'draft')

const entry = (collection: string) => (Object.hasOwn(WRITE, collection) ? WRITE[collection as keyof typeof WRITE] : undefined)

export const writeRule = (collection: string): WriteRule => entry(collection)?.rule ?? 'never'

export type AgentCollection = keyof typeof WRITE
/** The collections open to the agent with this rule (#309: every one of them has a trash). */
export const collectionsWith = (rule: Exclude<WriteRule, 'never'>) => (Object.keys(WRITE) as AgentCollection[]).filter((c) => WRITE[c].rule === rule)

/** Keeps the allowed fields of an agent write; a closed collection fails with `Agent.CollectionClosed`. */
export function allowWrite(collection: string, data: Record<string, unknown>): Result<{ rule: Exclude<WriteRule, 'never'>; data: Record<string, unknown>; dropped: string[] }> {
  const e = entry(collection)
  if (!e) return Result.failure(Err.forbidden('Agent.CollectionClosed', 'Bu kayıt türü asistana kapalı.'))
  const allowed = new Set<string>(e.fields)
  for (const k of ALWAYS_DROPPED) allowed.delete(k)
  const kept: Record<string, unknown> = {}
  const dropped: string[] = []
  for (const [k, v] of Object.entries(data)) {
    if (allowed.has(k)) kept[k] = v
    else dropped.push(k)
  }
  return Result.success({ rule: e.rule, data: kept, dropped })
}
