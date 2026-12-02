// #27: `admin.hidden` per role. Editors keep Projeler, Yazılar (#49), Talepler, Giden E-postalar (#254), E-posta Şablonları (#256), Site Bilgileri plus media/categories; admins see all.
// Access control is untouched. #289 (decision 68): media is not hidden because the photo pickers in the project and guide forms open
// its list and create drawers; its own screens (/admin/collections/media/...) send the editor to Fotoğraflar on the server
// (src/app/(payload)/admin/collections/media, src/lib/admin/mediaRoute.ts).
// The editor's nav is cut to decision 67's menu by kolay/Nav (#293); media stays reachable only through the pickers and drawers, its own screens redirect (#289).
import { describe, expect, it } from 'vitest'

import { hiddenFromEditor } from '@/access'
import config from '@/payload.config'

const editor = { id: 1, role: 'editor' }
const admin = { id: 2, role: 'admin' }
const editorVisible = ['projects', 'guides', 'leads', 'outgoing-emails', 'email-templates', 'siteSettings', 'media', 'categories']

describe('admin nav per role', async () => {
  const c = await config
  const entities = [...c.collections.filter((e) => !e.slug.startsWith('payload-')).map((e) => ({ slug: e.slug, hidden: e.admin.hidden })), ...c.globals.filter((e) => !e.slug.startsWith('payload-')).map((e) => ({ slug: e.slug, hidden: e.admin.hidden }))]
  const isHidden = (e: (typeof entities)[number], user: unknown) => (typeof e.hidden === 'function' ? e.hidden({ user } as never) : e.hidden === true)

  it('editor keeps only the entities it needs', () => {
    expect(entities.filter((e) => !isHidden(e, editor)).map((e) => e.slug).sort()).toEqual([...editorVisible].sort())
  })

  // #192: Menüler is hidden from everyone too: the site's menus are built in code, so its edits changed nothing.
  // #279: legacy-tombstones is internal bookkeeping written only by the media hooks.
  // #384: agent-conversations are each person's own chats, shown only on the Asistan screen's Geçmiş.
  it('admin sees everything except the always-hidden lead photos, tombstones, Asistan chats and Menüler', () => {
    expect(entities.filter((e) => isHidden(e, admin)).map((e) => e.slug)).toEqual(['lead-photos', 'legacy-tombstones', 'agent-conversations', 'navigation'])
  })

  it('a missing user is treated as hidden (fail closed)', () => {
    expect(hiddenFromEditor({ user: undefined })).toBe(true)
    expect(hiddenFromEditor({ user: null })).toBe(true)
  })
})
