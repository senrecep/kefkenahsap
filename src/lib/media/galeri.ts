import type { Where } from 'payload'

import { routing } from '@/i18n/routing'
import { TRASH_DAYS } from '@/lib/trash/purge'

import type { I18nSync } from './i18nSync'
import type { MediaStatus } from './publish'
import type { MediaUse } from './whereUsed'
import { approvalTags, type TagRef } from './taxonomy'

/** Target size for the client-side downscale: long edge ≤ max, never upscaled. */
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height))
  return { width: Math.round(width * scale), height: Math.round(height * scale) }
}

export type BadgeTone = 'ok' | 'wait' | 'busy' | 'muted' | 'bad'

/** #216: a photo no save has touched for this long has no tagImage job working on it any more (a job takes seconds; retries are queued minutes apart). */
export const AI_STALL_MS = 15 * 60_000

type AiState = { status?: MediaStatus | null; aiSuggestion?: unknown; alt?: string | null; aiFailure?: unknown; updatedAt?: string | null }

/**
 * #216: a pending photo with nothing to review (no suggestion, no alt text) whose tagImage job failed (aiFailure, written
 * by the job) or is gone: shows "Hazırlanamadı" and the retry button instead of waiting forever. #287: `jobQueued` is
 * whether a tagImage job row is still queued or running (a success deletes the row); when nobody asked, only the clock
 * can tell. A photo untouched for 15 minutes is stuck even with a job row left (its process died).
 */
export function aiStalled(doc: AiState, nowMs: number, aiEnabled: boolean, jobQueued?: boolean): boolean {
  if (!aiEnabled || doc.status === 'approved' || doc.status === 'hidden' || doc.aiSuggestion || doc.alt?.trim()) return false
  if (doc.aiFailure || jobQueued === false) return true
  const touched = doc.updatedAt ? Date.parse(doc.updatedAt) : NaN
  return nowMs - touched >= AI_STALL_MS
}

/**
 * Status badge shown on each Fotoğraflar card, worded as in the Kolay Panel state table (surface brief). A pending image
 * is "ready to review" once it has an AI suggestion or alt text.
 */
export function mediaBadge(doc: AiState, nowMs: number, aiEnabled: boolean, jobQueued?: boolean): { tone: BadgeTone; label: string } {
  if (doc.status === 'approved') return { tone: 'ok', label: 'Sitede' }
  if (doc.status === 'hidden') return { tone: 'muted', label: 'Gizli' }
  if (doc.aiSuggestion || doc.alt?.trim()) return { tone: 'wait', label: 'Onayınızı bekliyor' }
  // AI is off (setting or no key): no job is coming, so neither "hazırlıyor" nor an error is true.
  if (!aiEnabled) return { tone: 'muted', label: 'Yapay zekâ kapalı' }
  if (aiStalled(doc, nowMs, true, jobQueued)) return { tone: 'bad', label: 'Hazırlanamadı' }
  return { tone: 'busy', label: 'Yapay zekâ hazırlıyor' }
}

/**
 * #287: the per-photo job reads to keep when the grid reloads in full. A "no job" read may be stale (retried from another
 * tab), so it is dropped and the card falls back to the clock; a "queued" read only keeps the card polling until corrected.
 */
export const stillQueued = (jobs: Record<number, boolean>): Record<number, boolean> => Object.fromEntries(Object.entries(jobs).filter(([, queued]) => queued))

type Orderable = { id: number | string; _media_media_order?: string | null }

/**
 * Moves list[from] to index `to` and builds the matching Payload `/api/reorder` request:
 * the item lands right before (less) or after (greater) the item currently at `to`.
 */
export function reorder<T extends Orderable>(
  list: readonly T[],
  from: number,
  to: number,
): { next: T[]; request: { id: T['id']; newKeyWillBe: 'greater' | 'less'; target: { id: T['id']; key: string | null } } } | null {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return null
  const target = list[to]!
  const next = list.filter((_, i) => i !== from)
  next.splice(to, 0, list[from]!)
  return {
    next,
    request: {
      id: list[from]!.id,
      newKeyWillBe: to > from ? 'greater' : 'less',
      target: { id: target.id, key: target._media_media_order ?? null },
    },
  }
}

/** #284: photos per "Daha fazla göster" page (surface brief §2). */
export const PAGE_SIZE = 48

/** #284: the Fotoğraflar filter pills. Kategorisiz is a pill of its own, so it cannot combine with a chosen category. #286: Çöp kutusu. */
export type PhotoFilter = MediaStatus | 'all' | 'uncategorized' | 'trash'

/**
 * #284: Fotoğraflar view → Payload `where`. Search looks in the title and the tarif (alt text). `exclude` drops the photos
 * already on screen, so "Daha fazla göster" never skips one that left the filter (approved under "Onay bekleyen") the way
 * an offset page would.
 */
export function mediaWhere({ filter, category, q, exclude }: { filter: PhotoFilter; category?: number; q?: string; exclude?: readonly number[] }): Where {
  const and: Where[] = []
  // The request also sends trash=true: Payload leaves trashed photos out of every other read.
  if (filter === 'trash') and.push({ deletedAt: { exists: true } })
  else if (filter === 'uncategorized') and.push({ category: { exists: false } })
  // A missing status is the collection default, pending (as mediaBadge reads it).
  else if (filter === 'pending') and.push({ or: [{ status: { equals: 'pending' } }, { status: { exists: false } }] })
  else if (filter !== 'all') and.push({ status: { equals: filter } })
  if (category && filter !== 'uncategorized') and.push({ category: { equals: category } })
  const term = q?.trim()
  if (term) and.push({ or: [{ title: { like: term } }, { alt: { like: term } }] })
  // One comma list (Payload splits it), not where[...][not_in][n]: ~500 bracket keys would overflow the URL.
  if (exclude?.length) and.push({ id: { not_in: exclude.join(',') } })
  return and.length ? { and } : {}
}

/** A `where` as Payload REST query parameters (`where[and][0][category][exists]=false`). */
export function whereParams(where: Where): string {
  const params = new URLSearchParams()
  const add = (value: unknown, key: string) => {
    if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) add(v, `${key}[${k}]`)
    else params.append(key, String(value))
  }
  add(where, 'where')
  return params.toString()
}

/** #291: the `?durum=` value for each pill (Turkish, as the surface brief names the URL state). */
export const FILTER_PARAM: Record<PhotoFilter, string> = {
  all: 'tumu',
  pending: 'onay-bekleyen',
  approved: 'sitede',
  hidden: 'gizli',
  uncategorized: 'kategorisiz',
  trash: 'cop',
}

/** #291: a `?durum=` search param → its pill; anything unknown (or repeated) → undefined, so the opening rule applies. */
export function filterFromParam(value: string | string[] | undefined): PhotoFilter | undefined {
  if (typeof value !== 'string') return undefined
  return (Object.keys(FILTER_PARAM) as PhotoFilter[]).find((f) => FILTER_PARAM[f] === value)
}

const DAY_MS = 86_400_000

/** #286: the Çöp kutusu card line. The purge deletes TRASH_DAYS after `deletedAt`; whole days left, rounded up. */
export function trashLabel(deletedAt: string | null | undefined, nowMs: number): string {
  const at = deletedAt ? Date.parse(deletedAt) : NaN
  if (Number.isNaN(at)) return ''
  // Capped: the page's clock ticks once a minute, so a photo trashed just now can look slightly in the future.
  const days = Math.min(TRASH_DAYS, Math.ceil((at + TRASH_DAYS * DAY_MS - nowMs) / DAY_MS))
  return days > 0 ? `${days} gün sonra silinecek` : 'Bugün silinecek'
}

const USE_KIND: Record<string, string> = {
  categories: 'Kategori',
  projects: 'Proje',
  guides: 'Rehber yazısı',
  pages: 'Sayfa',
  regions: 'Bölge',
  references: 'Referans',
}
const GLOBAL_LINE: Record<string, string> = { homepage: 'Ana sayfa', siteSettings: 'Site bilgileri (paylaşım görseli)' }

/** #286: the Sil dialog's "Bu fotoğraf şu sayfalarda kullanılıyor" lines, one per page (several fields of a page are one line). */
export function whereUsedLines(uses: readonly MediaUse[]): string[] {
  const lines = uses.map((u) => {
    if (GLOBAL_LINE[u.collection]) return GLOBAL_LINE[u.collection]!
    const title = u.title || `#${u.id}`
    // media.category: the photo is shown in its own category's gallery.
    return u.field === 'media.category' ? `Kategori galerisi: ${title}` : `${USE_KIND[u.collection] ?? u.collection}: ${title}`
  })
  return [...new Set(lines)]
}

/** Karar 91: Fotoğraflar opens on "Onay bekleyen" when anything waits, else on "Tümü". */
export const openingFilter = (pending: number): PhotoFilter => (pending > 0 ? 'pending' : 'all')

export type AiReview = { confidence?: number; categoryAgrees?: boolean; doubtful: boolean; addTags: string[] }

/**
 * #192: what a Galeri card shows about the AI suggestion: its confidence and category match (only when the suggestion has
 * them), whether to flag it (confidence under 0.5, or the photo does not fit its category), and the names of the tags
 * "Onayla" will attach (approvalTags, the rule the approve hook runs). No suggestion → null.
 */
export function aiReview(doc: { aiSuggestion?: unknown; tags?: (number | { id: number })[] | null }, tags: TagRef[]): AiReview | null {
  const s = doc.aiSuggestion
  if (!s || typeof s !== 'object') return null
  const { confidence, categoryAgrees } = s as { confidence?: unknown; categoryAgrees?: unknown }
  const current = (doc.tags ?? []).map((t) => (typeof t === 'number' ? t : t.id))
  const added = approvalTags(s, tags, current).filter((id) => !current.includes(id))
  return {
    ...(typeof confidence === 'number' && { confidence }),
    ...(typeof categoryAgrees === 'boolean' && { categoryAgrees }),
    doubtful: (typeof confidence === 'number' && confidence < 0.5) || categoryAgrees === false,
    addTags: added.map((id) => tags.find((t) => t.id === id)!.name),
  }
}

/** #203: the card line about the other languages, from the photo's stored i18nSync state (no hashing in the browser). */
export function localesStatus(sync: I18nSync | null | undefined): { tone: BadgeTone; label: string } {
  if (sync?.pending?.length) return { tone: 'busy', label: 'TR değişti, çeviriliyor…' }
  const names = (reason: string) => routing.locales.filter((l) => sync?.stale?.[l] === reason).map((l) => l.toUpperCase())
  const parts = [
    [names('edited'), 'Elle düzenlendi, güncel olmayabilir'],
    [names('failed'), 'Çevrilemedi, eski olabilir'],
  ] as const
  const label = parts.filter(([l]) => l.length).map(([l, text]) => `${text}: ${l.join(', ')}`).join(' · ')
  return label ? { tone: 'wait', label } : { tone: 'ok', label: 'Diller: güncel' }
}

// The Tags collection's axis order (src/collections/Tags.ts); labels shortened and in plain Turkish for the editor.
export const AXIS_LABELS: [string, string][] = [
  ['type', 'Ürün türü'],
  ['wood', 'Ahşap türü'],
  ['setting', 'Mekan'],
  ['finish', 'Renk / cila'],
  ['stage', 'Aşama'],
]

/** #289: the edit panel's tag checkboxes, under their axis; names sorted the Turkish way, empty axes left out. */
export function tagGroups(tags: readonly TagRef[]): { axis: string; label: string; tags: TagRef[] }[] {
  return AXIS_LABELS.map(([axis, label]) => ({
    axis,
    label,
    tags: tags.filter((t) => t.axis === axis).sort((a, b) => a.name.localeCompare(b.name, 'tr')),
  })).filter((g) => g.tags.length > 0)
}

/**
 * #289: the keys of the edit panel's form that differ from what it opened with. Only those are saved, so a field the
 * editor did not touch never overwrites a value written meanwhile (the AI's title and tarif on a fresh upload).
 */
export function editChanges<T extends Record<string, unknown>>(before: T, after: T): Partial<T> {
  return Object.fromEntries(Object.entries(after).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(before[k]))) as Partial<T>
}
