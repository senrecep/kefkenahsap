import { describe, expect, it } from 'vitest'

import { liveLocales, newlyLive, publishEmail } from './notify'

describe('newlyLive (#266)', () => {
  it.each([
    { before: [], after: ['tr'], expected: ['tr'] },
    { before: ['tr'], after: ['tr', 'en'], expected: ['en'] },
    { before: ['tr'], after: ['tr'], expected: [] },
    { before: ['tr', 'en'], after: ['tr'], expected: [] },
  ])('$before → $after gives $expected', ({ before, after, expected }) => {
    expect(newlyLive(before, after)).toEqual(expected)
  })
})

describe('liveLocales', () => {
  const doc = { _status: 'published', slug: { tr: 'deck', en: 'deck-en', de: 'x' }, name: { tr: 'Deck', en: 'Deck', de: '  ' } }

  it('a locale is live with both slug and title in the published doc (PLAN §5.1)', () => {
    expect(liveLocales(doc, 'name')).toEqual(['tr', 'en'])
  })

  it('nothing is live when the main doc is not published', () => {
    expect(liveLocales({ ...doc, _status: 'draft' }, 'name')).toEqual([])
    expect(liveLocales(null, 'name')).toEqual([])
  })
})

describe('publishEmail', () => {
  const mail = publishEmail(
    {
      kind: 'Rehber',
      title: 'Deck <bakımı>',
      by: 'Ayşe',
      locales: ['en'],
      pages: [{ locale: 'en', url: 'https://site.test/en/guides/deck-care' }],
      adminUrl: 'https://site.test/admin/collections/guides/7',
    },
    'https://site.test',
  )

  it('says what, who and which language went live, with the page and admin links', () => {
    expect(mail.subject).toBe('Yayınlandı: Rehber — Deck <bakımı> (İngilizce)')
    expect(mail.html).toContain('Deck &#60;bakımı&#62;')
    expect(mail.html).not.toContain('<bakımı>')
    expect(mail.html).toContain('Ayşe')
    expect(mail.html).toContain('İngilizce')
    expect(mail.html).toContain('href="https://site.test/en/guides/deck-care"')
    expect(mail.html).toContain('href="https://site.test/admin/collections/guides/7"')
    expect(mail.text).toContain('https://site.test/en/guides/deck-care')
    expect(mail.text).toContain('https://site.test/admin/collections/guides/7')
  })
})
