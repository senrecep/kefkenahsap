import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'
import type { Where } from 'payload'

export const PAGE_SIZE = 24
/** No-JS "?sayfa=N" renders N pages at once; capped so one request stays cheap. */
export const MAX_PAGES = 20
/** Postgres `integer` primary keys. */
const MAX_ID = 2_147_483_647
/** Cursor for the feed's first page after the curated selection: every id is below it. */
export const START_CURSOR_ID = MAX_ID

export type GalleryQuery = { category?: string; tag?: string; page: number; cursor?: number }
type Params = Record<string, string | string[] | undefined>

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined

/** Opaque keyset cursor: the last shown media id. */
export const encodeCursor = (id: number) => Buffer.from(`c${id}`).toString('base64url')

/** Gallery URL/feed params (`kategori`, `etiket`, `sayfa`, `cursor`) — validated at the trust boundary. */
export function parseGalleryQuery(params: Params): Result<GalleryQuery> {
  const category = first(params.kategori)
  const tag = first(params.etiket)
  for (const slug of [category, tag])
    if (slug !== undefined && (slug.length > 120 || !SLUG.test(slug)))
      return Result.failure(Err.validation('Gallery.BadFilter', 'Geçersiz filtre.'))

  let cursor: number | undefined
  const rawCursor = first(params.cursor)
  if (rawCursor !== undefined) {
    const m = /^c([1-9]\d{0,9})$/.exec(Buffer.from(rawCursor, 'base64url').toString())
    if (!m || Number(m[1]) > MAX_ID) return Result.failure(Err.validation('Gallery.BadCursor', 'Geçersiz sayfa imleci.'))
    cursor = Number(m[1])
  }

  const page = Math.min(MAX_PAGES, Math.max(1, Number.parseInt(first(params.sayfa) ?? '1', 10) || 1))
  return Result.success({
    ...(category ? { category } : {}),
    ...(tag ? { tag } : {}),
    page,
    ...(cursor ? { cursor } : {}),
  })
}

/**
 * Payload `where` for the public gallery, newest first (sort `-id`). Approval is also enforced here, independent of access control.
 * `exclude`: ids already shown on the curated first page, so the feed never repeats them.
 */
export function galleryWhere(f: { categoryId?: number; tagId?: number; cursor?: number; exclude?: number[] }): Where & { and: Where[] } {
  return {
    and: [
      { status: { equals: 'approved' } },
      // find already skips the trash; joins (category pages, image prev/next) do not (#277).
      { deletedAt: { exists: false } },
      // The image page is addressed by seoFilename; without one the card would link to a 404.
      { seoFilename: { exists: true } },
      ...(f.categoryId ? [{ category: { equals: f.categoryId } }] : []),
      ...(f.tagId ? [{ tags: { in: [f.tagId] } }] : []),
      ...(f.cursor ? [{ id: { less_than: f.cursor } }] : []),
      ...(f.exclude?.length ? [{ id: { not_in: f.exclude } }] : []),
    ],
  }
}
