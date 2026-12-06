import type { ServerProps } from 'payload'
import { redirect } from 'next/navigation'

import { roleOf } from '@/access'

/**
 * #292: the editor never sees Payload's own trash lists (their tab stays in the list header); he is sent to the Çöp
 * kutusu screen, which restores but never deletes for good. A `beforeList` slot, rendered in the trash list too.
 * Media has no slot: its whole route goes to Fotoğraflar (#289, `editorMediaRedirect`).
 * This is also what hides Payload's bulk «Geri yükle» from him (#393, decision 108): it shows on collection-level update
 * permission, which a Where access (decision 93) can't take away without the editor's normal editing.
 * shortcut: the read-only trashed-doc page (/trash/:id) has no list slot; only reachable from the trash list itself.
 */
export function EditorTrashRedirect({ params, payload, user }: ServerProps) {
  const segments = (params as { segments?: string[] } | undefined)?.segments
  if (segments?.[2] === 'trash' && roleOf(user) !== 'admin') redirect(`${payload.config.routes.admin}/cop-kutusu`)
  return null
}
