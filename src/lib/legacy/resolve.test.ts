import { describe, expect, it } from 'vitest'

import { isLegacyPageTarget, resolveLegacy, resolveTrashedPhoto, tombstoneCandidate, type LegacyMaps, type Tombstones } from './resolve'

const maps: LegacyMaps = {
  media: { '2018/09/1-1': { file: 'havuz-kenari-iroko-deck.webp', seedKey: 'deck-ve-zeminler/1-1.webp' }, '2021/02/kapidolap2': { file: 'surgulu-kapi.webp', seedKey: 'kapi-dolap-ve-seperator/kapidolap2.webp' } },
  attachments: {
    '/korkuluk-ve-cit/whatsapp-image-2021-06-08/': { slug: 'bahce-korkulugu', seedKey: 'korkuluk-ve-cit/whatsapp-image-2021-06-08.webp' },
    '/ahsap-yapilar/4-10/': { slug: 'ahsap-sundurma', seedKey: 'ahsap-yapilar/4-10.webp' },
  },
  attachmentPaths: new Set(['/korkuluk-ve-cit/whatsapp-image-2021-06-08/', '/korkuluk-ve-cit/whatsapp-image-1999-01-01/', '/33-2/', '/deck-ve-zeminler/attachment/13/']),
}
const CDN = 'https://cdn.kefkenahsap.com'
const r = (p: string, q = '') => resolveLegacy(p, q, maps, CDN)

describe('resolveLegacy — media files', () => {
  it('sends any WP size variant of a matched image to the CDN original (301)', () => {
    for (const p of ['/wp-content/uploads/2018/09/1-1.jpg', '/wp-content/uploads/2018/09/1-1-400x400.jpg', '/wp-content/uploads/2018/09/1-1-1024x768.jpg'])
      expect(r(p)).toEqual({ kind: 'redirect', status: 301, location: `${CDN}/havuz-kenari-iroko-deck.webp` })
  })
  it('matches percent-encoded Turkish file names', () => {
    expect(r('/wp-content/uploads/2021/02/kap%C4%B1dolap2-300x200.jpeg')).toEqual({ kind: 'redirect', status: 301, location: `${CDN}/surgulu-kapi.webp` })
  })
  it('answers 410 for theme/plugin uploads outside YYYY/MM', () => {
    expect(r('/wp-content/uploads/revslider/business-1/apple-x-80x80.jpg')).toEqual({ kind: 'gone' })
  })

  it('answers 410 for uploads that were not carried over', () => {
    expect(r('/wp-content/uploads/2018/09/unknown-400x400.jpg')).toEqual({ kind: 'gone' })
    expect(r('/wp-content/uploads/2026/01/brief.mp3')).toEqual({ kind: 'gone' })
  })
})

describe('resolveLegacy — pages', () => {
  it('maps old category and info pages to their /tr page (with or without trailing slash)', () => {
    expect(r('/deck-ve-zeminler/')).toEqual({ kind: 'redirect', status: 301, location: '/tr/deck-ve-zeminler' })
    expect(r('/ireko-teak')).toEqual({ kind: 'redirect', status: 301, location: '/tr/ireko-teak' })
    expect(r('/hakkimizda/')).toEqual({ kind: 'redirect', status: 301, location: '/tr/hakkimizda' })
    expect(r('/kefken-ahsap-dekorasyon/')).toEqual({ kind: 'redirect', status: 301, location: '/tr' })
  })
  it('matches old page slugs case-insensitively, like WordPress did', () => {
    expect(r('/Deck-ve-Zeminler/')).toEqual({ kind: 'redirect', status: 301, location: '/tr/deck-ve-zeminler' })
    expect(r('/FEED/')).toEqual({ kind: 'redirect', status: 301, location: '/tr' })
  })
  it('survives a malformed percent-escape', () => {
    expect(r('/wp-content/uploads/2018/09/%E0%A4%A.jpg')).toEqual({ kind: 'gone' })
  })
  it('keeps the query string on page redirects', () => {
    expect(r('/iletisim/', '?utm_source=gbp')).toEqual({ kind: 'redirect', status: 301, location: '/tr/iletisim?utm_source=gbp' })
  })
  it('answers 410 for unmapped one- and three-segment attachment pages', () => {
    expect(r('/33-2/')).toEqual({ kind: 'gone' })
    expect(r('/deck-ve-zeminler/attachment/13/')).toEqual({ kind: 'gone' })
  })

  it('sends matched attachment pages to the image page and unmatched ones to 410', () => {
    expect(r('/korkuluk-ve-cit/whatsapp-image-2021-06-08/')).toEqual({ kind: 'redirect', status: 301, location: '/tr/galeri/bahce-korkulugu' })
    expect(r('/korkuluk-ve-cit/whatsapp-image-1999-01-01/')).toEqual({ kind: 'gone' })
  })
})

describe('resolveLegacy — renamed categories (#172)', () => {
  it('sends the old WordPress page straight to the new TR slug (one hop)', () => {
    expect(r('/ahsap-yapilar/')).toEqual({ kind: 'redirect', status: 301, location: '/tr/sundurma-ve-ahsap-cati' })
  })
  it('leaves the localized category paths to the category page (it knows which slug is live)', () => {
    expect(r('/tr/ahsap-yapilar')).toEqual({ kind: 'pass' })
    expect(r('/en/wooden-structures')).toEqual({ kind: 'pass' })
    expect(r('/tr/sundurma-ve-ahsap-cati')).toEqual({ kind: 'pass' })
  })
  it('still sends old attachment pages under the category to the image page', () => {
    expect(r('/ahsap-yapilar/4-10/')).toEqual({ kind: 'redirect', status: 301, location: '/tr/galeri/ahsap-sundurma' })
  })
})

describe('resolveLegacy — WordPress internals and new URLs', () => {
  it('retires WordPress endpoints with 410', () => {
    for (const p of ['/wp-admin/', '/wp-login.php', '/xmlrpc.php', '/wp-json/wp/v2/posts', '/category/genel/', '/author/admin/'])
      expect(r(p)).toEqual({ kind: 'gone' })
  })
  it('sends the feed and WP search to the new home and search pages', () => {
    expect(r('/feed/')).toEqual({ kind: 'redirect', status: 301, location: '/tr' })
    expect(r('/', '?s=deck')).toEqual({ kind: 'redirect', status: 301, location: '/tr/ara?q=deck' })
  })
  it('passes through new site URLs and unknown paths', () => {
    expect(r('/tr/deck-ve-zeminler')).toEqual({ kind: 'pass' })
    expect(r('/')).toEqual({ kind: 'pass' })
    expect(r('/some-new-thing')).toEqual({ kind: 'pass' })
  })
})

// #279 (decisions 71, 88, 94, 95): a trashed photo answers 302, a deleted one 301, both straight to its category page.
describe('resolveLegacy — trashed and deleted photos', () => {
  const tombs: Tombstones = {
    bySeedKey: {
      'deck-ve-zeminler/1-1.webp': { status: 301, targets: { tr: '/tr/deck-ve-zeminler', en: '/en/decking' } },
      'kapi-dolap-ve-seperator/kapidolap2.webp': { status: 302, targets: { tr: '/tr/galeri', en: '/en/gallery' } },
      'korkuluk-ve-cit/whatsapp-image-2021-06-08.webp': { status: 301, targets: { tr: '/tr/korkuluk-ve-cit', en: '/en/gallery' } },
    },
    bySlug: { 'bahce-korkulugu': { status: 301, targets: { tr: '/tr/korkuluk-ve-cit', en: '/en/gallery', de: '/de/galerie' } } },
  }
  const t = (p: string) => resolveLegacy(p, '', maps, CDN, tombs)

  it('sends every WP size variant of a deleted upload to the category page, not the CDN file', () => {
    for (const p of ['/wp-content/uploads/2018/09/1-1.jpg', '/wp-content/uploads/2018/09/1-1-400x400.jpg', '/wp-content/uploads/2018/09/1-1-1024x768.jpg'])
      expect(t(p)).toEqual({ kind: 'redirect', status: 301, location: '/tr/deck-ve-zeminler' })
  })
  it('decodes and NFC-normalises the file name before the lookup; a trashed photo answers 302', () => {
    expect(t('/wp-content/uploads/2021/02/kap%C4%B1dolap2-300x200.jpeg')).toEqual({ kind: 'redirect', status: 302, location: '/tr/galeri' })
    // A decomposed name (i + U+0307) folds to the same file.
    expect(t('/wp-content/uploads/2021/02/kapi%CC%87dolap2.jpeg')).toEqual({ kind: 'redirect', status: 302, location: '/tr/galeri' })
  })
  it('sends the attachment page straight to the category page (no second hop via /tr/galeri/<slug>)', () => {
    expect(t('/korkuluk-ve-cit/whatsapp-image-2021-06-08/')).toEqual({ kind: 'redirect', status: 301, location: '/tr/korkuluk-ve-cit' })
  })
  it('leaves photos without a tombstone on their old target', () => {
    expect(t('/ahsap-yapilar/4-10/')).toEqual({ kind: 'redirect', status: 301, location: '/tr/galeri/ahsap-sundurma' })
    expect(t('/wp-content/uploads/2026/01/brief.mp3')).toEqual({ kind: 'gone' })
  })
})

describe('resolveTrashedPhoto — the gallery page of a trashed or deleted photo', () => {
  const galleryPaths = { tr: '/galeri', en: '/gallery', de: '/galerie' }
  const tombs: Tombstones = {
    bySeedKey: {},
    bySlug: { 'bahce-korkulugu': { status: 301, targets: { tr: '/tr/korkuluk-ve-cit', en: '/en/railings', de: '/de/galerie' } } },
  }
  const g = (p: string) => resolveTrashedPhoto(p, galleryPaths, tombs)
  it('goes to that locale\'s target (its gallery when the category has no slug there)', () => {
    expect(g('/tr/galeri/bahce-korkulugu')).toEqual({ kind: 'redirect', status: 301, location: '/tr/korkuluk-ve-cit' })
    expect(g('/en/gallery/bahce-korkulugu')).toEqual({ kind: 'redirect', status: 301, location: '/en/railings' })
    expect(g('/de/galerie/bahce-korkulugu')).toEqual({ kind: 'redirect', status: 301, location: '/de/galerie' })
  })
  it('passes other photos, the gallery itself and another locale\'s gallery path', () => {
    expect(g('/tr/galeri/baska-foto')).toEqual({ kind: 'pass' })
    expect(g('/tr/galeri')).toEqual({ kind: 'pass' })
    expect(g('/en/galeri/bahce-korkulugu')).toEqual({ kind: 'pass' })
  })
})

describe('tombstoneCandidate — only these paths wait for the tombstone list', () => {
  const galleryPaths = { tr: '/galeri', en: '/gallery' }
  const c = (p: string) => tombstoneCandidate(p, maps, galleryPaths)
  it('is true for mapped uploads, mapped attachment pages and gallery photo pages', () => {
    expect(c('/wp-content/uploads/2018/09/1-1-400x400.jpg')).toBe(true)
    expect(c('/Korkuluk-ve-cit/whatsapp-image-2021-06-08')).toBe(true)
    expect(c('/en/gallery/bahce-korkulugu')).toBe(true)
  })
  it('is false for everything else', () => {
    for (const p of ['/wp-content/uploads/2018/09/unknown.jpg', '/deck-ve-zeminler/', '/tr/deck-ve-zeminler', '/tr/galeri', '/tr', '/'])
      expect(c(p), p).toBe(false)
  })
})

describe('isLegacyPageTarget (#281: an old WP page 301s to this TR path)', () => {
  it('is true for the TR slug of a category an old WP page points at, renamed ones under their new slug', () => {
    // docs/legacy/wp-pages.json: /deck-ve-zeminler/, /merdivenler/; /ahsap-yapilar/ was renamed to sundurma-ve-ahsap-cati (#172).
    for (const s of ['deck-ve-zeminler', 'merdivenler', 'sundurma-ve-ahsap-cati']) expect(isLegacyPageTarget(s), s).toBe(true)
  })
  it('is false for a category no old page points at', () => {
    for (const s of ['yeni-kategori', 'ahsap-yapilar', '']) expect(isLegacyPageTarget(s), s).toBe(false)
  })
})
