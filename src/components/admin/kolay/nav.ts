import { roleOf } from '@/access'
import { viewHref, type AdminViews } from './tabs'

type Entities<C extends string = string, G extends string = string> = { collections: C[]; globals: G[] }

/** Decision 67: the Payload entities in the editor's menu. An allowlist, so a new collection stays out until it is added here. */
const EDITOR_NAV: Entities = { collections: ['projects', 'guides', 'leads', 'outgoing-emails'], globals: ['siteSettings'] }

/**
 * #293: the entities the left nav lists. Editors get decision 67's list; the admin keeps Payload's own.
 * Only the nav is cut: media and categories stay routable for Fotoğraflar and the upload/relationship drawers (decision 68).
 */
export function navEntities<C extends string, G extends string>(user: unknown, visible: Entities<C, G>): Entities<C, G> {
  if (roleOf(user) !== 'editor') return visible
  return {
    collections: visible.collections.filter((s) => EDITOR_NAV.collections.includes(s)),
    globals: visible.globals.filter((s) => EDITOR_NAV.globals.includes(s)),
  }
}

/**
 * The Kolay links above the Payload nav. A link whose admin view is not registered yet is left out.
 * "Ana sayfa" (the dashboard) is the editor's only: the admin's nav already has the site's "Ana Sayfa" global.
 */
export function navLinks(user: unknown, views: AdminViews, admin = '/admin'): { label: string; href: string }[] {
  const links: [string, string | undefined][] = [
    ['Ana sayfa', roleOf(user) === 'editor' ? admin : undefined],
    ['Fotoğraflar', viewHref(views, ['fotograflar', 'galeri'], admin)],
    ['Kategoriler (metin)', viewHref(views, ['kategori-metni'], admin)],
    ['Asistan', viewHref(views, ['asistan'], admin)],
  ]
  return links.flatMap(([label, href]) => (href ? [{ label, href }] : []))
}

/** Entities the editor's dashboard should not list (Payload's CollectionCards widget computes its own visibility). */
export const editorHiddenEntities = (all: Entities): string[] => [
  ...all.collections.filter((s) => !EDITOR_NAV.collections.includes(s)),
  ...all.globals.filter((s) => !EDITOR_NAV.globals.includes(s)),
]
