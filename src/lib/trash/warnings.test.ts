import { describe, expect, it } from 'vitest'

import { categoryTrashWarnings, pageTrashWarnings } from './warnings'

describe('categoryTrashWarnings (#281)', () => {
  it('says nothing for an empty category no old page points at', () => {
    expect(categoryTrashWarnings({ photos: 0, legacyTarget: false })).toEqual([])
  })
  it('names the photo count: they lose their category when it is deleted for good', () => {
    expect(categoryTrashWarnings({ photos: 12, legacyTarget: false })).toEqual(['Bu kategoride 12 fotoğraf var; kategorisiz kalırlar.'])
  })
  it('adds the old-site warning for a legacy redirect target', () => {
    expect(categoryTrashWarnings({ photos: 1, legacyTarget: true })).toEqual([
      'Bu kategoride 1 fotoğraf var; kategorisiz kalırlar.',
      'Eski sitedeki bu sayfanın adresi buraya yönleniyor; kategori çöp kutusundayken o adres “Sayfa bulunamadı” gösterir.',
    ])
    expect(categoryTrashWarnings({ photos: 0, legacyTarget: true })).toHaveLength(1)
  })
})

describe('pageTrashWarnings (#282)', () => {
  it('says nothing for a page no old address points at', () => {
    expect(pageTrashWarnings({ legacyTarget: false })).toEqual([])
  })
  it("an old WP address keeps working with the site's built-in text (the fixed route falls back), so it says that", () => {
    expect(pageTrashWarnings({ legacyTarget: true })).toEqual(['Eski sitedeki bu sayfanın adresi buraya yönleniyor; sayfa çöp kutusundayken o adreste sitenin hazır metni görünür.'])
  })
})
