import { describe, expect, it } from 'vitest'

import { bodyPhotoIds, bodyPhotos, guidePlainText, parseSaveInput, withoutPhotos } from './review'

// Hand-built Lexical: a heading, a paragraph, two media uploads (one populated, as depth ≥ 1 returns it), one upload of
// another collection, and a table cell holding a third photo.
const p = (text: string) => ({ type: 'paragraph', children: [{ type: 'text', text }] })
const upload = (value: unknown, relationTo = 'media') => ({ type: 'upload', relationTo, value, fields: null })
const body = () => ({
  root: {
    type: 'root',
    children: [
      { type: 'heading', tag: 'h2', children: [{ type: 'text', text: 'Deck bakımı' }] },
      p('Yılda bir yağlanır.'),
      upload(12),
      upload({ id: 34, url: '/x.webp' }),
      upload(12, 'documents'),
      { type: 'table', children: [{ type: 'tablerow', children: [{ type: 'tablecell', children: [upload(56), p('Hücre')] }] }] },
    ],
  },
})

describe('bodyPhotoIds', () => {
  it('lists media uploads in order, numbers or populated docs, nested ones too, each once', () => {
    const b = body()
    b.root.children.push(upload(12) as never)
    expect(bodyPhotoIds(b)).toEqual([12, 34, 56])
  })
  it('bodyPhotos keeps each node value, so the populated doc reaches the preview', () => {
    expect(bodyPhotos(body())).toEqual([{ id: 12, value: 12 }, { id: 34, value: { id: 34, url: '/x.webp' } }, { id: 56, value: 56 }])
  })
  it('an empty or missing body has none', () => {
    expect(bodyPhotoIds(null)).toEqual([])
    expect(bodyPhotoIds({ root: { type: 'root', children: [] } })).toEqual([])
  })
})

describe('withoutPhotos', () => {
  it('drops only the rejected media uploads, at any depth, and leaves the input untouched', () => {
    const b = body()
    const out = withoutPhotos(b, new Set([34, 56]))
    expect(bodyPhotoIds(out)).toEqual([12])
    // The other collection's upload with the same id stays; the text and the table stay.
    expect(JSON.stringify(out)).toContain('"relationTo":"documents"')
    expect(JSON.stringify(out)).toContain('Hücre')
    expect(bodyPhotoIds(b)).toEqual([12, 34, 56])
  })
  it('nothing rejected returns the same content', () => {
    const b = body()
    expect(withoutPhotos(b, new Set())).toEqual(b)
  })
})

describe('guidePlainText', () => {
  it('joins title, excerpt, body text and FAQ for the claim check', () => {
    const text = guidePlainText({ title: 'Başlık', excerpt: 'Giriş', body: body(), faq: [{ q: 'Soru?', a: 'Cevap 2019' }] })
    for (const part of ['Başlık', 'Giriş', 'Deck bakımı', 'Yılda bir yağlanır.', 'Hücre', 'Soru?', 'Cevap 2019']) expect(text).toContain(part)
  })
})

describe('parseSaveInput', () => {
  it('reads rejected body photo ids and the cover answer', () => {
    expect(parseSaveInput({ rejectedPhotoIds: [3, 4], rejectCover: true })).toMatchObject({ ok: true, value: { rejectedPhotoIds: [3, 4], rejectCover: true } })
    expect(parseSaveInput({})).toMatchObject({ ok: true, value: { rejectedPhotoIds: [], rejectCover: false } })
  })
  it('refuses ids that are not positive integers, or a non-boolean cover answer', () => {
    for (const bad of [{ rejectedPhotoIds: ['x'] }, { rejectedPhotoIds: [0] }, { rejectedPhotoIds: 5 }, { rejectCover: 'yes' }]) {
      const r = parseSaveInput(bad)
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.errors[0]!.code).toBe('Wizard.BadRequest')
    }
  })
})
