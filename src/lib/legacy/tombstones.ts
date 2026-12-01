import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'
import type { DateTimeProvider } from 'tsentials/time'

import { livePaths } from '@/lib/i18n/published'

import type { Tombstone, Tombstones } from './resolve'

type Photo = { seedKey?: string | null; seoFilename?: string | null; category?: number | null }
type Category = {
  id: number
  slug?: Record<string, string | null | undefined> | null
  name?: Record<string, string | null | undefined> | null
}

const empty = (): Tombstones => ({ bySeedKey: {}, bySlug: {} })

/**
 * #279: the list the proxy redirects by. `categories` holds only the published, untrashed ones; a category is a target
 * in each locale where its slug and name are filled (decision 95), else that locale's gallery (decision 91).
 * A photo still in the trash (302) wins over its tombstone (301, decision 88/94).
 */
export function buildTombstones(input: {
  trashed: Photo[]
  deleted: Photo[]
  categories: Category[]
  liveSlugs: ReadonlySet<string>
  galleryPaths: Record<string, string>
}): Tombstones {
  const { galleryPaths } = input
  const byId = new Map(
    input.categories.map((c) => {
      const byLocale = Object.fromEntries(
        Object.keys(galleryPaths).map((l) => [l, { slug: c.slug?.[l], title: c.name?.[l] }]),
      )
      return [c.id, livePaths(byLocale, (l, s) => `/${l}/${s}`)]
    }),
  )
  const targets = (category: number | null | undefined) => {
    const live = category == null ? undefined : byId.get(category)
    return Object.fromEntries(
      Object.entries(galleryPaths).map(([l, g]) => [l, live?.[l] ?? `/${l}${g}`]),
    )
  }
  const out = empty()
  const add = (p: Photo, status: Tombstone['status']) => {
    const t = { status, targets: targets(p.category) }
    if (p.seedKey) out.bySeedKey[p.seedKey] = t
    if (p.seoFilename && !input.liveSlugs.has(p.seoFilename)) out.bySlug[p.seoFilename] = t
  }
  for (const p of input.deleted) add(p, 301)
  for (const p of input.trashed) add(p, 302)
  return out
}

/**
 * The proxy's copy of the list (trash-2 §5): fresh for `ttlMs`; after that the first caller starts one refresh and
 * everyone keeps the old list meanwhile. Only a cold cache waits (for the same load). A failed load keeps the old list
 * (fail open: the map's old target) until the next TTL.
 */
export function createTombstoneCache({
  load,
  clock,
  ttlMs,
}: {
  load: () => Promise<Result<Tombstones>>
  clock: DateTimeProvider
  ttlMs: number
}) {
  let data: Tombstones | undefined
  let at = 0
  let inflight: Promise<Tombstones> | undefined
  const refresh = () =>
    (inflight ??= load()
      .catch((e: unknown) => Result.failure<Tombstones>(Err.fromException(e)))
      .then((r) => {
        data = r.ok ? r.value : (data ?? empty())
        at = clock.utcNowMs()
        inflight = undefined
        return data
      }))
  return {
    get(): Promise<Tombstones> {
      if (!data) return refresh()
      if (clock.utcNowMs() - at >= ttlMs) void refresh()
      return Promise.resolve(data)
    },
  }
}
