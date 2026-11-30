import { describe, expect, it } from 'vitest'

import { categoryDraftData, cleanCategoryMarkdown, parseCategoryRunInput } from './category'

describe('parseCategoryRunInput (#302)', () => {
  it('reads the category id and the notes, one per line', () => {
    const r = parseCategoryRunInput({ categoryId: 7, notes: '- iroko\n\n• çam  ' })
    expect(r.ok && r.value).toEqual({ categoryId: 7, notes: ['iroko', 'çam'] })
  })

  it('notes are optional', () => {
    const r = parseCategoryRunInput({ categoryId: '7' })
    expect(r.ok && r.value).toEqual({ categoryId: 7, notes: [] })
  })

  it('refuses a missing or bad category id and too many notes', () => {
    const code = (b: unknown) => {
      const r = parseCategoryRunInput(b)
      return r.ok ? 'ok' : r.errors[0]!.code
    }
    expect(code({})).toBe('Wizard.CategoryRequired')
    expect(code({ categoryId: -1 })).toBe('Wizard.CategoryRequired')
    expect(code({ categoryId: 7, notes: 'x\n'.repeat(41) })).toBe('Draft.NotesTooLong')
    expect(code({ categoryId: 7, notes: 'x'.repeat(4001) })).toBe('Draft.NotesTooLong')
  })
})

describe('cleanCategoryMarkdown (#302): the category editor has no table, image or link', () => {
  it('drops table rows and every image, keeps link text', () => {
    const md = 'Giriş [bağlantı](https://x.test) metni.\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n![media:3]()\n\n![x](https://x.test/a.jpg)\n\nSon.'
    expect(cleanCategoryMarkdown(md).split('\n').filter(Boolean)).toEqual(['Giriş bağlantı metni.', 'Son.'])
  })
})

describe('categoryDraftData (#302)', () => {
  it('writes only shortDesc, body and faq: never priceGuide, _status or any other field', () => {
    const out = { shortDesc: 'Kısa', body: { root: {} }, faq: [{ q: 'S?', a: 'C.', id: 'x' }], priceGuide: { min: 1 }, _status: 'published' }
    expect(categoryDraftData(out as never)).toEqual({ shortDesc: 'Kısa', body: { root: {} }, faq: [{ q: 'S?', a: 'C.' }] })
  })
})
