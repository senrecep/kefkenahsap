import type { ServerProps } from 'payload'
import Link from 'next/link'

import { roleOf } from '@/access'
import { editorHiddenEntities, navLinks } from './kolay/nav'

/**
 * The Kolay links at the top of the admin sidebar: Ana sayfa (editors), Fotoğraflar (the /admin/galeri view, karar 68), and later Kategoriler (metin) (reuses Payload's nav link classes).
 * The nav itself is cut per role in kolay/Nav (#293). Payload's dashboard cards compute their own visibility, so the editor's are hidden here.
 */
export function GaleriNavLink({ user, payload }: ServerProps) {
  const { collections, globals, admin, routes } = payload.config
  const hiddenCards = editorHiddenEntities({ collections: collections.map((c) => c.slug), globals: globals.map((g) => g.slug) })
    .map((slug) => `.collections__card-list > :has(#card-${slug})`)
    .join(',')
  return (
    <>
      {roleOf(user) === 'editor' && <style>{`${hiddenCards}{display:none}`}</style>}
      {navLinks(user, admin.components?.views ?? {}, routes.admin).map(({ label, href }) => (
        <Link key={href} className="nav__link" href={href} prefetch={false}>
          <span className="nav__link-label">{label}</span>
        </Link>
      ))}
    </>
  )
}
