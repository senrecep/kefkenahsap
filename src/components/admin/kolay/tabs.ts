import { roleOf } from '@/access'

export type TabKey = 'home' | 'photos' | 'add' | 'assistant' | 'leads'
export type SheetItem = { label: string; href: string }
export type ShellTab = { key: TabKey; label: string; href: string | null; items: SheetItem[] }

export type AdminViews = Record<string, { path?: string } | undefined>

/** The route of the first registered view among `keys`, under the admin route. */
export const viewHref = (views: AdminViews, keys: string[], admin: string) => {
  const path = keys.map((k) => views[k]?.path).find(Boolean)
  return path ? `${admin}${path}` : undefined
}

/**
 * The editor's phone bottom bar (surface brief §1): Ana sayfa · Fotoğraflar · (+) Ekle · Asistan · Talepler.
 * A tab whose admin view is not registered yet is left out, so later issues only register the view.
 * `views` is `admin.components.views`, `admin` is `routes.admin`. The admin role keeps the full Payload nav and gets no bar.
 */
export function shellTabs(user: unknown, views: AdminViews, admin = '/admin'): ShellTab[] {
  if (roleOf(user) !== 'editor') return []
  const photos = viewHref(views, ['fotograflar', 'galeri'], admin)
  const assistant = viewHref(views, ['asistan'], admin)
  const items: SheetItem[] = [
    ...(photos ? [{ label: 'Fotoğraf ekle', href: photos }] : []),
    // #301: the project wizard once registered; the Payload form until then.
    { label: 'Yeni proje', href: viewHref(views, ['yeni-proje'], admin) ?? `${admin}/collections/projects/create` },
    // #297: the guide wizard once registered; the Payload form until then.
    { label: 'Yeni yazı', href: viewHref(views, ['yeni-yazi'], admin) ?? `${admin}/collections/guides/create` },
  ]
  const tabs: (ShellTab | false)[] = [
    { key: 'home', label: 'Ana sayfa', href: admin, items: [] },
    !!photos && { key: 'photos', label: 'Fotoğraflar', href: photos, items: [] },
    { key: 'add', label: 'Ekle', href: null, items },
    !!assistant && { key: 'assistant', label: 'Asistan', href: assistant, items: [] },
    { key: 'leads', label: 'Talepler', href: `${admin}/collections/leads`, items: [] },
  ]
  return tabs.filter((t): t is ShellTab => t !== false)
}

const within = (path: string, href: string) => path === href || path.startsWith(`${href}/`)

/** The tab for the current path: Ana sayfa only on /admin itself, others by route prefix, Ekle on the screens it opens. */
export function activeTab(tabs: ShellTab[], path: string): TabKey | null {
  const hit = tabs.find((t) => (t.key === 'home' ? path === t.href : t.href ? within(path, t.href) : t.items.some((i) => within(path, i.href))))
  return hit?.key ?? null
}
