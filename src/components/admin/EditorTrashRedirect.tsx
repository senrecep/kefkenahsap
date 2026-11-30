import type { ServerProps } from 'payload'
import { redirect } from 'next/navigation'

import { roleOf } from '@/access'

/**
 * #286, #292: the editor never sees Payload's own trash lists (their tab stays in the list header). Photos go to
 * Fotoğraflar' "Çöp kutusu", every other collection to the Çöp kutusu screen; both restore but never delete for good.
 * A `beforeList` slot, rendered in the trash list too.
 * shortcut: the read-only trashed-doc page (/trash/:id) has no list slot; only reachable from the trash list itself.
 */
export function EditorTrashRedirect({ params, payload, user }: ServerProps) {
  const segments = (params as { segments?: string[] } | undefined)?.segments
  if (segments?.[2] !== 'trash' || roleOf(user) === 'admin') return null
  const admin = payload.config.routes.admin
  redirect(segments[1] === 'media' ? `${admin}/galeri?durum=cop` : `${admin}/cop-kutusu`)
}
