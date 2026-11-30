import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'
import { createFakeDateTimeProvider } from 'tsentials/time'
import { describe, expect, it } from 'vitest'

import type { Tombstones } from './resolve'
import { buildTombstones, createTombstoneCache } from './tombstones'

const galleryPaths = { tr: '/galeri', en: '/gallery', de: '/galerie' }
const korkuluk = { id: 1, slug: { tr: 'korkuluk-ve-cit', en: 'railings-and-fences', de: null }, name: { tr: 'Korkuluk ve Çit', en: 'Railings and fences', de: null } }

describe('buildTombstones (decisions 71, 88, 91, 95)', () => {
  it('a deleted photo answers 301 to its category in each locale, that locale’s gallery where the category has no slug', () => {
    const out = buildTombstones({ trashed: [], deleted: [{ seedKey: 'k/a.webp', seoFilename: 'ahsap-korkuluk', category: 1 }], categories: [korkuluk], liveSlugs: new Set(), galleryPaths })
    const t = { status: 301, targets: { tr: '/tr/korkuluk-ve-cit', en: '/en/railings-and-fences', de: '/de/galerie' } }
    expect(out).toEqual({ bySeedKey: { 'k/a.webp': t }, bySlug: { 'ahsap-korkuluk': t } })
  })
  it('a category that is gone (deleted, trashed or unpublished: not in the list) sends every locale to its gallery', () => {
    const out = buildTombstones({ trashed: [], deleted: [{ seedKey: 'c/b.webp', seoFilename: null, category: 7 }, { seedKey: 'c/c.webp', category: null }], categories: [korkuluk], liveSlugs: new Set(), galleryPaths })
    const gallery = { status: 301, targets: { tr: '/tr/galeri', en: '/en/gallery', de: '/de/galerie' } }
    expect(out).toEqual({ bySeedKey: { 'c/b.webp': gallery, 'c/c.webp': gallery }, bySlug: {} })
  })
  it('a slug filled without its name is not live in that locale', () => {
    const half = { id: 2, slug: { tr: 'pergola', en: 'pergolas' }, name: { tr: 'Pergola', en: '' } }
    const out = buildTombstones({ trashed: [], deleted: [{ seedKey: 'p/a.webp', category: 2 }], categories: [half], liveSlugs: new Set(), galleryPaths })
    expect(out.bySeedKey['p/a.webp']!.targets).toEqual({ tr: '/tr/pergola', en: '/en/gallery', de: '/de/galerie' })
  })
  it('a photo still in the trash answers 302, also over its own tombstone; one without a seedKey has only its gallery page', () => {
    const out = buildTombstones({
      trashed: [{ seedKey: 'k/a.webp', seoFilename: 'ahsap-korkuluk', category: 1 }, { seedKey: null, seoFilename: 'yeni-foto', category: 1 }],
      deleted: [{ seedKey: 'k/a.webp', seoFilename: 'ahsap-korkuluk', category: 1 }],
      categories: [korkuluk],
      liveSlugs: new Set(),
      galleryPaths,
    })
    expect(out.bySeedKey['k/a.webp']!.status).toBe(302)
    expect(out.bySlug['ahsap-korkuluk']!.status).toBe(302)
    expect(out.bySlug['yeni-foto']!.status).toBe(302)
    expect(Object.keys(out.bySeedKey)).toEqual(['k/a.webp'])
  })
  it('a gallery slug a live photo holds again is left to that photo', () => {
    const out = buildTombstones({ trashed: [], deleted: [{ seedKey: 'k/a.webp', seoFilename: 'ahsap-korkuluk', category: 1 }], categories: [korkuluk], liveSlugs: new Set(['ahsap-korkuluk']), galleryPaths })
    expect(out.bySlug).toEqual({})
    expect(out.bySeedKey['k/a.webp']).toBeDefined()
  })
})

describe('createTombstoneCache (trash-2 §5: 30 s TTL, single flight, stale-while-revalidate, fail open)', () => {
  const v = (n: number): Tombstones => ({ bySeedKey: { [`k${n}`]: { status: 301, targets: { tr: `/tr/c${n}` } } }, bySlug: {} })
  const setup = () => {
    const clock = createFakeDateTimeProvider(new Date('2026-11-30T12:00:00Z'))
    const calls: ((r: Result<Tombstones>) => void)[] = []
    const load = () => new Promise<Result<Tombstones>>((resolve) => calls.push(resolve))
    return { clock, calls, cache: createTombstoneCache({ load, clock, ttlMs: 30_000 }) }
  }

  it('cold: concurrent callers wait for one shared load', async () => {
    const { calls, cache } = setup()
    const a = cache.get()
    const b = cache.get()
    expect(calls).toHaveLength(1)
    calls[0]!(Result.success(v(1)))
    expect(await a).toEqual(v(1))
    expect(await b).toEqual(v(1))
  })
  it('within the TTL nothing is loaded; after it one refresh runs while callers get the old list at once', async () => {
    const { clock, calls, cache } = setup()
    const first = cache.get()
    calls[0]!(Result.success(v(1)))
    await first
    clock.advance(29_999)
    expect(await cache.get()).toEqual(v(1))
    expect(calls).toHaveLength(1)
    clock.advance(1)
    expect(await cache.get()).toEqual(v(1))
    expect(await cache.get()).toEqual(v(1))
    expect(calls).toHaveLength(2)
    calls[1]!(Result.success(v(2)))
    await new Promise((r) => setTimeout(r, 0))
    expect(await cache.get()).toEqual(v(2))
    expect(calls).toHaveLength(2)
  })
  it('a failed load keeps the old list (empty when cold) and waits a TTL before trying again', async () => {
    const { clock, calls, cache } = setup()
    const cold = cache.get()
    calls[0]!(Result.failure(Err.unexpected('Tombstones.Unreachable', 'down')))
    expect(await cold).toEqual({ bySeedKey: {}, bySlug: {} })
    expect(await cache.get()).toEqual({ bySeedKey: {}, bySlug: {} })
    expect(calls).toHaveLength(1)
    clock.advance(30_000)
    void cache.get()
    calls[1]!(Result.success(v(3)))
    await new Promise((r) => setTimeout(r, 0))
    expect(await cache.get()).toEqual(v(3))
  })
  it('a load that throws counts as a failure, never a rejected get()', async () => {
    const clock = createFakeDateTimeProvider(new Date('2026-11-30T12:00:00Z'))
    let n = 0
    const cache = createTombstoneCache({ load: async () => (++n === 1 ? Promise.reject(new Error('boom')) : Result.success(v(4))), clock, ttlMs: 30_000 })
    expect(await cache.get()).toEqual({ bySeedKey: {}, bySlug: {} })
    clock.advance(30_000)
    void cache.get()
    await new Promise((r) => setTimeout(r, 0))
    expect(await cache.get()).toEqual(v(4))
  })
})
