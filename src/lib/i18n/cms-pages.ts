import { routing } from '@/i18n/routing'

import { localizedPathname } from './pathname'

/** Fixed routes whose text can come from a `pages` doc, with the slugs (any locale) that doc may have. */
export const CMS_PAGES = {
  '/hakkimizda': ['hakkimizda', 'about'],
  '/kvkk': ['kvkk', 'privacy'],
  '/cerez-politikasi': ['cerez-politikasi', 'cookies'],
} as const satisfies Record<string, string[]>

/** Public path of a `pages` doc: its fixed route in `locale` (/de/datenschutz for `privacy`), else /locale/slug. */
export function cmsPagePath(locale: string, slug: string): string {
  const route = (Object.keys(CMS_PAGES) as (keyof typeof CMS_PAGES)[]).find((r) => (CMS_PAGES[r] as readonly string[]).includes(slug))
  return route ? localizedPathname(routing, { locale, href: route }) : `/${locale}/${slug}`
}
