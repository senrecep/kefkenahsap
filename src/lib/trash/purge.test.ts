import { describe, expect, it } from 'vitest'
import { createFakeDateTimeProvider } from 'tsentials/time'

import { purgeCutoff, purgeOrder } from './purge'

describe('purgeCutoff (decision 69: 7 days in the trash)', () => {
  it('is exactly 7 days before now', () => {
    expect(purgeCutoff(createFakeDateTimeProvider(new Date('2026-12-08T03:30:00.000Z')))).toBe('2026-12-01T03:30:00.000Z')
  })
})

describe('purgeOrder (projects_rels.media_id cascades, media.category_id is set null: media goes last)', () => {
  it('keeps only trash-enabled collections and puts media last', () => {
    const order = purgeOrder([{ slug: 'media', trash: true }, { slug: 'leads' }, { slug: 'categories', trash: true }, { slug: 'projects', trash: true }, { slug: 'users', trash: false }])
    expect(order).toEqual(['categories', 'projects', 'media'])
  })

  it('media alone', () => {
    expect(purgeOrder([{ slug: 'leads' }, { slug: 'media', trash: true }])).toEqual(['media'])
  })
})
