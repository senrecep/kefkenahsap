import type { ServerProps } from 'payload'
import Link from 'next/link'

import { roleOf } from '@/access'

// Editors reach photos and categories through Fotoğraflar. `admin.hidden` would break the form pickers (#289); the media routes send
// the editor to Fotoğraflar on the server (src/app/(payload)/admin/collections/media), so this only spares him a link that bounces.
const editorHiddenLinks = ['media', 'categories']
  .flatMap((slug) => [`.nav a[href*="/collections/${slug}"]`, `.collections__card-list > :has(#card-${slug})`])
  .join(',')

/**
 * Puts "Fotoğraflar" (the /admin/galeri view, karar 68) and "Kategoriler (metin)" (the category text wizard, #302) at the
 * top of the admin sidebar (reuses Payload's nav link classes). Editors do not see the categories list, so this is their way in.
 */
export function GaleriNavLink({ user }: ServerProps) {
  return (
    <>
      {roleOf(user) === 'editor' && <style>{`${editorHiddenLinks}{display:none}`}</style>}
      <Link className="nav__link" href="/admin/galeri" prefetch={false}>
        <span className="nav__link-label">Fotoğraflar</span>
      </Link>
      <Link className="nav__link" href="/admin/kategori-metni" prefetch={false}>
        <span className="nav__link-label">Kategoriler (metin)</span>
      </Link>
    </>
  )
}
