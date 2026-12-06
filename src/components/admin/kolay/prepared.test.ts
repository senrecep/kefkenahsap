import { describe, expect, it } from 'vitest'

import { ago, preparedGroups } from './prepared'

const now = Date.parse('2026-12-01T12:00:00.000Z')
const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString()
const run = (id: number, status: string, minutesAgo: number, extra: Record<string, unknown> = {}) => ({
  id,
  status,
  input: { topic: `Konu ${id}` },
  createdAt: at(minutesAgo),
  ...extra,
})

describe('ago (#296)', () => {
  it('says how long ago in Turkish, with digits', () => {
    expect(ago(at(0.2), now)).toBe('şimdi')
    expect(ago(at(5), now)).toBe('5 dakika önce')
    expect(ago(at(120), now)).toBe('2 saat önce')
    expect(ago(at(60 * 24 * 3), now)).toBe('3 gün önce')
  })
})

describe('preparedGroups (#296)', () => {
  const runs = [
    run(1, 'ready', 10, { resultRef: 'guides:41' }),
    run(2, 'running', 1),
    run(3, 'queued', 0.5),
    run(4, 'failed', 30, { error: 'Yapay zekâ şu an cevap vermedi.' }),
    run(5, 'ready', 200, { resultRef: 'guides:42' }),
  ]

  it('groups ready, in progress and failed; empty groups stay out', () => {
    const groups = preparedGroups(runs, {}, now)
    expect(groups.map((g) => [g.title, g.items.map((i) => i.id)])).toEqual([
      ['Hazır', [1, 5]],
      ['Hazırlanıyor', [2, 3]],
      ['Hazırlanamadı', [4]],
    ])
    expect(preparedGroups([runs[0]!], {}, now).map((g) => g.title)).toEqual(['Hazır'])
  })

  it('opens a ready draft in its form until the wizard screen is registered; nothing else links', () => {
    const [ready, busy, failed] = preparedGroups(runs, {}, now)
    expect(ready!.items[0]).toMatchObject({ topic: 'Konu 1', href: '/admin/collections/guides/41', when: '10 dakika önce' })
    expect(busy!.items[0]!.href).toBeNull()
    expect(failed!.items[0]).toMatchObject({ href: null, error: 'Yapay zekâ şu an cevap vermedi.' })
  })

  it('returns to the wizard on that run once the yeni-yazi view exists', () => {
    const groups = preparedGroups(runs, { 'yeni-yazi': { path: '/yeni-yazi' } }, now, '/panel')
    expect(groups.flatMap((g) => g.items.map((i) => i.href))).toEqual([
      '/panel/yeni-yazi?run=1',
      '/panel/yeni-yazi?run=5',
      '/panel/yeni-yazi?run=2',
      '/panel/yeni-yazi?run=3',
      '/panel/yeni-yazi?run=4',
    ])
  })

  it('a project run (#299) is named as a project and opens its project form, never the guide wizard', () => {
    const project = run(6, 'ready', 3, { kind: 'draftProject', input: { narration: "Beykoz'da iroko deck", mediaIds: [1] }, resultRef: 'projects:9' })
    const [ready] = preparedGroups([project], { 'yeni-yazi': { path: '/yeni-yazi' } }, now)
    expect(ready!.items[0]).toMatchObject({ topic: 'Fotoğraflardan proje', href: '/admin/collections/projects/9' })
  })

  it('#301: once the project wizard is registered, every project run returns to it on that run', () => {
    const views = { 'yeni-yazi': { path: '/yeni-yazi' }, 'yeni-proje': { path: '/yeni-proje' } }
    const ready = run(6, 'ready', 3, { kind: 'draftProject', resultRef: 'projects:9' })
    const failed = run(7, 'failed', 3, { kind: 'draftProject', error: 'Proje hazırlanamadı.' })
    const groups = preparedGroups([ready, failed], views, now)
    expect(groups.flatMap((g) => g.items.map((i) => i.href))).toEqual(['/admin/yeni-proje?run=6', '/admin/yeni-proje?run=7'])
  })

  it('a category text run (#302) returns to the kategori-metni wizard, even while yeni-yazi is not registered', () => {
    const cat = [
      run(6, 'ready', 5, { kind: 'draftCategory', input: { topic: 'Deck', categoryId: 3 } }),
      run(7, 'ready', 6, { kind: 'draftCategory', input: { categoryId: 3 }, resultRef: 'categories:3' }),
      run(8, 'failed', 7, { kind: 'draftCategory', input: { categoryId: 3 }, error: 'x' }),
    ]
    const views = { 'kategori-metni': { path: '/kategori-metni' } }
    expect(preparedGroups(cat, views, now).flatMap((g) => g.items.map((i) => [i.topic, i.href]))).toEqual([
      ['Deck', '/admin/kategori-metni?run=6'],
      ['Kategori metni', '/admin/kategori-metni?run=7'],
      ['Kategori metni', '/admin/kategori-metni?run=8'],
    ])
    // Without its view a saved category text still opens the category form; an unsaved one has nowhere to go.
    expect(preparedGroups(cat.slice(0, 2), {}, now).flatMap((g) => g.items.map((i) => i.href))).toEqual([null, '/admin/collections/categories/3'])
  })
})
