import { describe, expect, it } from 'vitest'

import { cmsPagePath } from './cms-pages'

// Expected paths are the localized segments in src/i18n/routing.ts, not the doc slug (#266 review).
describe('cmsPagePath', () => {
  it.each([
    { locale: 'tr', slug: 'kvkk', expected: '/tr/kvkk' },
    { locale: 'en', slug: 'about', expected: '/en/about' },
    { locale: 'de', slug: 'privacy', expected: '/de/datenschutz' },
    { locale: 'ru', slug: 'hakkimizda', expected: '/ru/o-nas' },
    { locale: 'de', slug: 'about', expected: '/de/ueber-uns' },
    { locale: 'en', slug: 'cerez-politikasi', expected: '/en/cookies' },
  ])('$locale + $slug → $expected', ({ locale, slug, expected }) => {
    expect(cmsPagePath(locale, slug)).toBe(expected)
  })

  it('an unknown slug falls back to /locale/slug', () => {
    expect(cmsPagePath('en', 'yeni-sayfa')).toBe('/en/yeni-sayfa')
  })
})
