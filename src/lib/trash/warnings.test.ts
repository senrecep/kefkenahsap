import { describe, expect, it } from 'vitest'

import { categoryTrashWarnings } from './warnings'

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
