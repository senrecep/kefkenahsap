import { describe, expect, it, vi } from 'vitest'

import { linkMediaOnPublish } from './projectMedia'

describe('linkMediaOnPublish', () => {
  it('logs the photos a media hook refused and still lets the publish through', async () => {
    const warn = vi.fn()
    const update = vi.fn(async () => ({ docs: [{ id: 1 }], errors: [{ id: 2, message: 'alt metin onaylı değil' }] }))
    const doc = { id: 9, _status: 'published', gallery: [1, 2], cover: 1 }
    const req = { payload: { update, logger: { warn } } }
    await expect(linkMediaOnPublish({ data: { _status: 'published' }, doc, req } as never)).resolves.toBe(doc)
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ project: 9, failed: [2] }), expect.any(String))
  })

  it('logs nothing when every photo was linked', async () => {
    const warn = vi.fn()
    const req = { payload: { update: async () => ({ docs: [{ id: 1 }], errors: [] }), logger: { warn } } }
    await linkMediaOnPublish({ data: {}, doc: { id: 9, _status: 'published', gallery: [1] }, req } as never)
    expect(warn).not.toHaveBeenCalled()
  })
})
