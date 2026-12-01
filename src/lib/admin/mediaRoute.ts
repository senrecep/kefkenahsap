import { Maybe } from 'tsentials/maybe'

/**
 * #289 (decision 68): where an editor who opens a Payload media URL (`/admin/collections/media/...rest`) is sent.
 * The trash list and its read-only pages go to Fotoğraflar' Çöp kutusu, every other screen to Fotoğraflar. The admin,
 * and a visitor without a session (Payload sends him to the login), get nothing.
 */
export function editorMediaRedirect(role: string | undefined, rest: string[], adminRoute: string): Maybe<string> {
  if (role !== 'editor') return Maybe.none()
  return Maybe.some(rest[0] === 'trash' ? `${adminRoute}/galeri?durum=cop` : `${adminRoute}/galeri`)
}
