import { describe, expect, it } from 'vitest'

import { restoreCalls } from './center'

const json = { 'Content-Type': 'application/json' }

describe('restoreCalls (#292: each collection restores through its own path)', () => {
  it('drafts → the #283 seam, tags/references → Payload PATCH ?trash=true, photos → one bulk call per 50', () => {
    const photos = Array.from({ length: 51 }, (_, i) => ({ collection: 'media' as const, id: i + 1 }))
    const calls = restoreCalls([
      { collection: 'projects', id: 7 },
      ...photos,
      { collection: 'tags', id: 3 },
      { collection: 'references', id: 4 },
      { collection: 'categories', id: 9 },
    ])
    expect(calls.map((c) => [c.path, c.init.method, c.init.body ?? null, c.refs.length])).toEqual([
      ['/api/media/bulk', 'POST', JSON.stringify({ action: 'restore', ids: photos.slice(0, 50).map((p) => p.id) }), 50],
      ['/api/media/bulk', 'POST', JSON.stringify({ action: 'restore', ids: [51] }), 1],
      ['/api/projects/7/restore', 'POST', null, 1],
      ['/api/tags/3?trash=true', 'PATCH', JSON.stringify({ deletedAt: null }), 1],
      ['/api/references/4?trash=true', 'PATCH', JSON.stringify({ deletedAt: null }), 1],
      ['/api/categories/9/restore', 'POST', null, 1],
    ])
    for (const c of calls) if (c.init.body) expect(c.init.headers).toEqual(json)
  })

  it('nothing selected, nothing sent', () => {
    expect(restoreCalls([])).toEqual([])
  })
})
