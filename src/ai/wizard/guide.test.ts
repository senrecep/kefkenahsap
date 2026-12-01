import { describe, expect, it } from 'vitest'

import { claimFlags, cleanBodyMarkdown, cleanWizardGuide, usablePhotoIds } from './guide'

describe('usablePhotoIds (#295): only server candidates that are approved and not in the trash', () => {
  it('drops pending, rejected and trashed photos', () => {
    const ids = usablePhotoIds([
      { id: 1, status: 'approved' },
      { id: 2, status: 'pending' },
      { id: 3, status: 'approved', deletedAt: '2026-11-29T10:00:00.000Z' },
      { id: 4, status: 'rejected' },
      { id: 5, status: 'approved', deletedAt: null },
    ])
    expect([...ids].sort()).toEqual([1, 5])
  })
})

describe('cleanBodyMarkdown (#295)', () => {
  const ok = new Set([1, 5])

  it('keeps an allowed photo and drops ids outside the candidates, unapproved or trashed', () => {
    const md = '## Başlık\n\n![media:1]()\n\n![media:2]()\n\n![media:3]()\n\n![media:99]()'
    expect(cleanBodyMarkdown(md, ok)).toBe('## Başlık\n\n![media:1]()\n\n\n\n\n\n')
  })

  it('drops uploads of other collections and plain image links (AI makes no images)', () => {
    expect(cleanBodyMarkdown('![users:1]()\n![Foto](https://example.com/a.jpg)\n![media:5]()', ok)).toBe('\n\n![media:5]()')
  })

  it('a photo inside a sentence goes on its own line, so the sentence around it survives', () => {
    expect(cleanBodyMarkdown('Önce metin ![media:5]() sonra metin.', ok)).toBe('Önce metin\n\n![media:5]()\n\nsonra metin.')
  })

  it('a photo in a list item leaves no empty bullet: the marker stays with the text', () => {
    expect(cleanBodyMarkdown('- ![media:5]() iroko', ok)).toBe('![media:5]()\n\n- iroko')
    expect(cleanBodyMarkdown('1. teak ![media:5]() iroko', ok)).toBe('1. teak\n\n![media:5]()\n\niroko')
    expect(cleanBodyMarkdown('- ![media:5]()', ok)).toBe('![media:5]()')
  })

  it('keeps a photo inside a table row in place', () => {
    expect(cleanBodyMarkdown('| ![media:1]() | iroko |', ok)).toBe('| ![media:1]() | iroko |')
  })

  it('removing one image cannot assemble an unchecked placeholder from the leftovers', () => {
    for (const md of ['!![media:99]()[media:666]()', '!![x](y)[[media:666](z)]()']) expect(cleanBodyMarkdown(md, ok)).not.toMatch(/!\[[^\]]*\]\(/)
  })

  it('turns links into their text: the model writes no URLs', () => {
    expect(cleanBodyMarkdown('Bkz. [bakım rehberi](https://example.com/x) ve **iroko**.', ok)).toBe('Bkz. bakım rehberi ve **iroko**.')
  })
})

describe('cleanWizardGuide (#295): the cover and categories obey the same server lists', () => {
  const photos = [
    { id: 1, status: 'approved' },
    { id: 2, status: 'pending' },
    { id: 3, status: 'approved', deletedAt: '2026-11-29T10:00:00.000Z' },
  ]
  const out = { title: 'T', excerpt: 'E', bodyMarkdown: '![media:1]()\n![media:2]()', faq: [], seo: { title: 'S', description: 'D' }, coverMediaId: 1, relatedCategoryIds: [3, 4, 99] }

  it('keeps an approved candidate cover, filters the body and keeps only offered categories', () => {
    expect(cleanWizardGuide(out, { photos, categoryIds: [3, 4] })).toEqual({ ...out, bodyMarkdown: '![media:1]()\n', coverMediaId: 1, relatedCategoryIds: [3, 4] })
  })

  it.each([[2], [3], [42]])('cover %i (pending, trashed or not a candidate) becomes null', (cover) => {
    expect(cleanWizardGuide({ ...out, coverMediaId: cover }, { photos, categoryIds: [3] }).coverMediaId).toBeNull()
  })
})

describe('claimFlags (#295): prices and years the input does not give', () => {
  const input = 'Konu: deck. Notlar: 2008 yılında başladık. Bugün: 2026-11-30.'
  it.each([
    ['Metrekaresi 12.000 TL civarındadır.', ['12.000 TL']],
    ['Bakım ₺450 tutar.', ['₺450']],
    ['Fiyatı 3 bin TL olur.', ['3 bin TL']],
    ["Toplam 1.250,50 TL'ye çıkar.", ['1.250,50 TL']],
    ['2019 yılında yapıldı.', ['2019']],
    ['2008 yılında başladık.', []],
    ['Bu yıl 2026 sezonu.', []],
    ['Tahta boyu 1200 mm ve kalınlığı 28 mm.', []],
    ['TLC bir kısaltmadır.', []],
    ['2000 adet ve 2000 mm ve 1990 kg ve 2010 m².', []],
    ['2019 yılında yapıldı.', ['2019'], 'Ürün kodu 20190.'],
    ['12.000 TL ve 2019 ve yine 12.000 TL.', ['12.000 TL', '2019']],
  ])('%s', (text, expected, extra = '') => {
    expect(claimFlags(text, input + extra)).toEqual(expected)
  })
})
