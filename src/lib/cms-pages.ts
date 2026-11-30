/** Fixed routes whose text can come from a `pages` doc, with the slugs (any locale) that doc may have. */
export const CMS_PAGES = {
  '/hakkimizda': ['hakkimizda', 'about'],
  '/kvkk': ['kvkk', 'privacy'],
  '/cerez-politikasi': ['cerez-politikasi', 'cookies'],
} as const satisfies Record<string, string[]>
