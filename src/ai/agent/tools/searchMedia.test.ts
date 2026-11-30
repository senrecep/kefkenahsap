import { describe, expect, it } from 'vitest'

import { mediaWhere, SearchMediaInput, shapeMedia } from './searchMedia'

describe('searchMedia (#306)', () => {
  it('builds one AND of the filters given', () => {
    expect(mediaWhere({ q: 'deck', categoryId: 3, tagIds: [4, 5], status: 'pending' })).toEqual({
      and: [
        { or: [{ title: { like: 'deck' } }, { alt: { like: 'deck' } }, { caption: { like: 'deck' } }] },
        { category: { equals: 3 } },
        { tags: { in: [4, 5] } },
        { status: { equals: 'pending' } },
      ],
    })
    expect(mediaWhere({ uncategorized: true })).toEqual({ and: [{ category: { exists: false } }] })
    expect(mediaWhere({})).toEqual({ and: [] })
  })
  it('limits the page to 24 and the search text to 100 characters', () => {
    expect(SearchMediaInput.safeParse({ limit: 25 }).success).toBe(false)
    expect(SearchMediaInput.safeParse({ q: 'x'.repeat(101) }).success).toBe(false)
    expect(SearchMediaInput.parse({}).limit).toBe(12)
  })
  it('returns id, texts, status, ids of relations and the thumbnail; nothing else', () => {
    const doc = { id: 7, title: 'Deck', alt: 'Ahşap deck', caption: 'c'.repeat(300), status: 'pending', category: 3, tags: [4], thumbnailURL: 'https://cdn/x.webp', aiFailure: { x: 1 }, legacy: { urls: [] } }
    expect(shapeMedia(doc)).toEqual({ id: 7, title: 'Deck', alt: 'Ahşap deck', caption: `${'c'.repeat(200)}…`, status: 'pending', category: 3, tags: [4], thumbnailURL: 'https://cdn/x.webp' })
  })
})
