import { describe, expect, it } from 'vitest'

import { ALWAYS_DROPPED, allowWrite, DRAFT_COLLECTIONS, writeRule } from './allowlist'

// Expected values come from the issue (#307), PLAN §15.3 (Agent and AI rules: no year or other project facts from AI)
// and decisions 34 / 86 / 91, not from the module.
const OPEN: Record<string, { rule: 'draft' | 'card'; allowed: string[]; denied: string[] }> = {
  projects: {
    rule: 'draft',
    allowed: ['title', 'story', 'cover', 'gallery', 'categories', 'tags', 'city', 'district', 'woodSpecies', 'finish'],
    denied: ['year', 'areaValue', 'areaUnit', 'duration', 'slug', 'featured', 'testimonial', 'reference', 'region', 'mapPin', 'aiDraft', 'aiTranslate', 'localeStatus'],
  },
  guides: {
    rule: 'draft',
    allowed: ['title', 'excerpt', 'body', 'faq', 'cover', 'relatedCategories', 'seo'],
    denied: ['slug', 'showAuthor', 'aiDraft'],
  },
  pages: { rule: 'draft', allowed: ['title', 'body', 'seo'], denied: ['slug', 'localeStatus'] },
  categories: {
    rule: 'draft',
    allowed: ['name', 'shortDesc', 'body', 'faq', 'cover', 'seo'],
    denied: ['media', 'slug', 'priceGuide', 'aiDraft'],
  },
  media: {
    rule: 'card',
    allowed: ['title', 'alt', 'caption', 'category', 'tags', 'project'],
    denied: ['status', 'featured', 'seoFilename', 'watermark', 'skipWatermark', 'aiFailure', 'i18nSync', 'localesSync', 'aiSuggestion', 'legacy', 'seedKey', 'lqip'],
  },
  tags: { rule: 'card', allowed: ['name', 'axis', 'description'], denied: ['slug'] },
  references: { rule: 'card', allowed: ['name', 'location', 'logo'], denied: ['logoPermission', 'projects'] },
}

const NEVER = ['regions', 'users', 'leads', 'lead-photos', 'outgoing-emails', 'redirects', 'email-templates', 'ai-usage', 'siteSettings', 'aiSettings', 'payload-preferences', 'nope']

describe('agent write allowlist (#307)', () => {
  it.each(Object.entries(OPEN))('%s keeps its allowed fields and drops the rest', (collection, { rule, allowed, denied }) => {
    expect(writeRule(collection)).toBe(rule)
    const data = Object.fromEntries([...allowed, ...denied].map((k) => [k, 'x']))
    const r = allowWrite(collection, data)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(Object.keys(r.value.data).sort()).toEqual([...allowed].sort())
    expect(r.value.dropped.sort()).toEqual([...denied].sort())
    expect(r.value.rule).toBe(rule)
  })

  it.each(Object.keys(OPEN))('%s always drops _status, deletedAt, priceGuide and testimonial', (collection) => {
    for (const k of ['_status', 'deletedAt', 'priceGuide', 'testimonial']) expect(ALWAYS_DROPPED).toContain(k)
    const r = allowWrite(collection, { _status: 'published', deletedAt: '2026-01-01', priceGuide: { min: 1 }, testimonial: { quote: 'q' } })
    expect(r.ok && r.value.data).toEqual({})
  })

  it('only projects, guides, pages and categories take a free draft write', () => {
    expect([...DRAFT_COLLECTIONS].sort()).toEqual(['categories', 'guides', 'pages', 'projects'])
  })

  it('media, tags and references are written only through a card', () => {
    expect(['media', 'tags', 'references'].map(writeRule)).toEqual(['card', 'card', 'card'])
  })

  it.each(NEVER)('%s is never opened', (collection) => {
    expect(writeRule(collection)).toBe('never')
    const r = allowWrite(collection, { title: 'x' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors[0]?.code).toBe('Agent.CollectionClosed')
  })

  it('an inherited key is not a collection', () => {
    expect(writeRule('constructor')).toBe('never')
    expect(writeRule('toString')).toBe('never')
  })
})
