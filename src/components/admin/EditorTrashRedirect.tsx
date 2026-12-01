import type { ServerProps } from 'payload'
import { redirect } from 'next/navigation'

import { roleOf } from '@/access'

/**
 * #286: the editor never sees Payload's own media trash list (its tab stays in the Görseller list header); he is sent to
 * Fotoğraflar' "Çöp kutusu", which restores but never deletes for good. Media `beforeList`, rendered in the trash list too.
 * shortcut: the read-only trashed-photo page (/trash/:id) has no list slot; only reachable from the trash list itself.
 */
export function EditorTrashRedirect({ params, payload, user }: ServerProps) {
  const segments = (params as { segments?: string[] } | undefined)?.segments
  if (segments?.[2] === 'trash' && roleOf(user) !== 'admin') redirect(`${payload.config.routes.admin}/galeri?durum=cop`)
  return null
}
