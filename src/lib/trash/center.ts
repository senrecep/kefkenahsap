import type { CollectionSlug, Payload, TypedUser } from 'payload'
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'
import type { DateTimeProvider } from 'tsentials/time'

import { BULK_MAX } from '@/lib/media/bulk'
import { trashLabel } from '@/lib/media/galeri'

/**
 * #292: how a trashed doc comes back. `seam` = POST /api/<c>/:id/restore (drafts, decision 92, #283); `bulk` = the
 * Fotoğraflar bulk restore (#286); `payload` = Payload's PATCH ?trash=true { deletedAt: null } (no drafts: tags, references).
 */
export type RestoreVia = 'seam' | 'bulk' | 'payload'

/** #292: the content collections with a trash, in the issue's order, with their Turkish type and title field. */
export const TRASH_KINDS = [
  { collection: 'media', kind: 'Fotoğraf', title: 'title', via: 'bulk' },
  { collection: 'projects', kind: 'Proje', title: 'title', via: 'seam' },
  { collection: 'guides', kind: 'Yazı', title: 'title', via: 'seam' },
  { collection: 'categories', kind: 'Kategori', title: 'name', via: 'seam' },
  { collection: 'tags', kind: 'Etiket', title: 'name', via: 'payload' },
  { collection: 'pages', kind: 'Sayfa', title: 'title', via: 'seam' },
  { collection: 'regions', kind: 'Bölge', title: 'name', via: 'seam' },
  { collection: 'references', kind: 'Referans', title: 'name', via: 'payload' },
] as const satisfies readonly { collection: CollectionSlug; kind: string; title: string; via: RestoreVia }[]

export type TrashCollection = (typeof TRASH_KINDS)[number]['collection']
export type TrashRow = { collection: TrashCollection; id: number; kind: string; title: string; thumb?: string; deletedAt: string; left: string }

type Doc = { id: number; deletedAt?: string | null; filename?: string | null; url?: string | null; sizes?: { w320?: { url?: string | null } | null } | null } & Record<string, unknown>

/**
 * #292: everything in the trash the user may read, newest first, with "N gün sonra silinecek" from `clock`.
 * `trash: true` alone also returns live docs; the `deletedAt` filter keeps the trash only. Main rows (where the trash
 * columns live), Turkish titles.
 * shortcut: every trashed doc at once (the purge keeps the trash to 7 days); page it if the trash ever holds thousands.
 */
export async function listTrash(payload: Payload, user: TypedUser, clock: DateTimeProvider): Promise<Result<TrashRow[]>> {
  const read = await Result.tryAsync(
    () =>
      Promise.all(
        TRASH_KINDS.map(async ({ collection, kind, title }) => {
          const { docs } = await payload.find({
            collection,
            where: { deletedAt: { exists: true } },
            trash: true,
            locale: 'tr',
            depth: 0,
            pagination: false,
            sort: '-deletedAt',
            overrideAccess: false,
            user,
            select: { [title]: true, deletedAt: true, ...(collection === 'media' ? { filename: true, url: true, sizes: { w320: { url: true } } } : {}) },
          })
          return (docs as unknown as Doc[]).map((d) => ({ collection, kind, d, title: String(d[title] || d.filename || `#${d.id}`) }))
        }),
      ),
    (e) => Err.unexpected('Trash.ListFailed', String(e)),
  )
  if (!read.ok) return read
  const now = clock.utcNowMs()
  const rows = read.value.flat().map(({ collection, kind, d, title }): TrashRow => {
    const thumb = collection === 'media' ? d.sizes?.w320?.url || d.url || '' : ''
    return { collection, id: d.id, kind, title, ...(thumb ? { thumb } : {}), deletedAt: d.deletedAt!, left: trashLabel(d.deletedAt, now) }
  })
  return Result.success(rows.sort((a, b) => Date.parse(b.deletedAt) - Date.parse(a.deletedAt)))
}

export type TrashRef = { collection: TrashCollection; id: number }
export type RestoreCall = { path: string; init: RequestInit; refs: TrashRef[] }

const VIA = Object.fromEntries(TRASH_KINDS.map((k) => [k.collection, k.via])) as Record<TrashCollection, RestoreVia>
const JSON_HEADERS = { 'Content-Type': 'application/json' }

/** #292: the requests that take `refs` out of the trash: photos in bulk calls of `bulkMax` (decision 89), the rest one by one. */
export function restoreCalls(refs: readonly TrashRef[], bulkMax = BULK_MAX): RestoreCall[] {
  const photos = refs.filter((r) => VIA[r.collection] === 'bulk')
  const calls: RestoreCall[] = []
  for (let i = 0; i < photos.length; i += bulkMax) {
    const chunk = photos.slice(i, i + bulkMax)
    calls.push({ path: '/api/media/bulk', init: { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ action: 'restore', ids: chunk.map((r) => r.id) }) }, refs: chunk })
  }
  for (const r of refs) {
    if (VIA[r.collection] === 'seam') calls.push({ path: `/api/${r.collection}/${r.id}/restore`, init: { method: 'POST' }, refs: [r] })
    if (VIA[r.collection] === 'payload')
      calls.push({ path: `/api/${r.collection}/${r.id}?trash=true`, init: { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ deletedAt: null }) }, refs: [r] })
  }
  return calls
}
