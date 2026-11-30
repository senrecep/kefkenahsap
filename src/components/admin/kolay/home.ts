import { FILTER_PARAM } from '@/lib/media/galeri'

import { type AdminViews, viewHref } from './tabs'

export type HomeCardKey = 'addPhotos' | 'pending' | 'leads' | 'failed' | 'guide' | 'project' | 'categoryText' | 'prepared' | 'trash'
export type HomeCard = { key: HomeCardKey; label: string; href: string; count?: number }
export type HomeCounts = { pending: number; leads: number; failed: number }

/** Cards that appear once the issue that builds their screen registers this `admin.components.views` key (no feature flag). */
const LATER: [HomeCardKey, string, string][] = [
  ['guide', 'Yeni yazı', 'yeni-yazi'],
  ['project', 'Fotoğraflardan proje', 'yeni-proje'],
  ['categoryText', 'Kategori metni', 'kategori-metni'],
  ['prepared', 'Hazırlananlar', 'hazirlananlar'],
  ['trash', 'Çöp kutusu', 'cop-kutusu'],
]

/**
 * #291: the big cards on the editor home, in the issue's order. `views` is `admin.components.views`, `admin` is `routes.admin`.
 * Hazırlanamayanlar has no pill of its own: those photos wait under "Onay bekleyen" with their "Hazırlanamadı" badge.
 */
export function homeCards(views: AdminViews, counts: HomeCounts, admin = '/admin'): HomeCard[] {
  const photos = viewHref(views, ['fotograflar', 'galeri'], admin)
  const pending = photos && `${photos}?durum=${FILTER_PARAM.pending}`
  const cards: (HomeCard | false | '' | undefined)[] = [
    photos && { key: 'addPhotos', label: 'Fotoğraf ekle', href: photos },
    pending && { key: 'pending', label: 'Onay bekleyenler', href: pending, count: counts.pending },
    { key: 'leads', label: 'Yeni talepler', href: `${admin}/collections/leads?where[status][equals]=new`, count: counts.leads },
    pending && { key: 'failed', label: 'Hazırlanamayanlar', href: pending, count: counts.failed },
    ...LATER.map(([key, label, view]) => {
      const href = viewHref(views, [view], admin)
      return href && { key, label, href }
    }),
  ]
  return cards.filter((c): c is HomeCard => !!c)
}

export type BudgetLine = { tone: 'info' | 'warn'; text: string }

/** #291: the AI budget line. The admin always sees it, the editor only from 80% used; no monthly limit, no line. */
export function budgetLine(role: string | undefined, usedPct: number | null): BudgetLine | null {
  if (usedPct == null || (role !== 'admin' && usedPct < 80)) return null
  if (usedPct >= 100) return { tone: 'warn', text: 'Bu ay için yapay zekâ bütçesi doldu. Fotoğraf yükleme ve elle düzenleme çalışmaya devam eder.' }
  return { tone: usedPct >= 80 ? 'warn' : 'info', text: `Bu ayki yapay zekâ bütçesinden kullanılan: %${Math.floor(usedPct)}` }
}
