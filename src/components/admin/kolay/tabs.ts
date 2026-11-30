import { roleOf } from '@/access'

export type TabKey = 'home' | 'photos' | 'add' | 'assistant' | 'leads'
export type SheetItem = { label: string; href: string }
export type ShellTab = { key: TabKey; label: string; href: string | null; items: SheetItem[] }

const ADMIN = '/admin'
const firstView = (views: readonly string[], candidates: string[]) => candidates.find((v) => views.includes(v))

/**
 * The editor's phone bottom bar (surface brief §1): Ana sayfa · Fotoğraflar · (+) Ekle · Asistan · Talepler.
 * A tab whose admin view is not registered yet is left out, so later issues only register the view.
 * `views` are the keys of `admin.components.views`. The admin keeps the full Payload nav and gets no bar.
 */
export function shellTabs(user: unknown, views: readonly string[]): ShellTab[] {
  if (roleOf(user) !== 'editor') return []
  const photos = firstView(views, ['fotograflar', 'galeri'])
  const assistant = firstView(views, ['asistan'])
  const items: SheetItem[] = [
    ...(photos ? [{ label: 'Fotoğraf ekle', href: `${ADMIN}/${photos}` }] : []),
    { label: 'Yeni proje', href: `${ADMIN}/collections/projects/create` },
    { label: 'Yeni yazı', href: `${ADMIN}/collections/guides/create` },
  ]
  const tabs: (ShellTab | false)[] = [
    { key: 'home', label: 'Ana sayfa', href: ADMIN, items: [] },
    !!photos && { key: 'photos', label: 'Fotoğraflar', href: `${ADMIN}/${photos}`, items: [] },
    { key: 'add', label: 'Ekle', href: null, items },
    !!assistant && { key: 'assistant', label: 'Asistan', href: `${ADMIN}/${assistant}`, items: [] },
    { key: 'leads', label: 'Talepler', href: `${ADMIN}/collections/leads`, items: [] },
  ]
  return tabs.filter((t): t is ShellTab => t !== false)
}

const within = (path: string, href: string) => path === href || path.startsWith(`${href}/`)

/** The tab for the current path: Ana sayfa only on /admin itself, others by route prefix, Ekle on the screens it opens. */
export function activeTab(tabs: ShellTab[], path: string): TabKey | null {
  const hit = tabs.find((t) => (t.key === 'home' ? path === t.href : t.href ? within(path, t.href) : t.items.some((i) => within(path, i.href))))
  return hit?.key ?? null
}
