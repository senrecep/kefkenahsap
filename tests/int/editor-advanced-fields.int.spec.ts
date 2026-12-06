// #293: advanced fields are hidden from editors with `admin.condition`; admins and server jobs (no user) keep them.
// Payload skips a field's validation while its condition is false, so the slug checks must still reject an editor's bad slug.
import { getPayload, type CollectionSlug, type Field, type Payload } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import config from '@/payload.config'

const editor = { id: 900_101, role: 'editor', collection: 'users', email: 'editor@example.test' } as never
const admin = { id: 900_102, role: 'admin', collection: 'users', email: 'admin@example.test' } as never
// Editor updates save drafts: a non-draft editor save publishes every language, which #265's guard refuses.
const asEditor = { overrideAccess: false, user: editor } as const

type Entry = { key: string; condition?: (...a: never[]) => unknown }
// Every field and tab with its key (`name`, or `tab:<label>` for unnamed tabs), layout wrappers walked through.
const walk = (fields: Field[]): Entry[] =>
  fields.flatMap((f): Entry[] => {
    const self = 'name' in f && f.name ? [{ key: f.name, condition: f.admin?.condition as Entry['condition'] }] : []
    if (f.type === 'tabs')
      return f.tabs.flatMap((t) => [{ key: 'name' in t && t.name ? t.name : `tab:${String(t.label)}`, condition: t.admin?.condition as Entry['condition'] }, ...walk(t.fields)])
    return [...self, ...('fields' in f && Array.isArray(f.fields) ? walk(f.fields) : [])]
  })

let payload: Payload
const cleanup: { collection: CollectionSlug; id: number }[] = []
beforeAll(async () => {
  payload = await getPayload({ config: await config })
})
afterAll(async () => {
  for (const { collection, id } of cleanup.reverse()) await payload.delete({ collection, id }).catch(() => {})
})

describe('advanced fields per role', () => {
  // The issue's list: map pin, area and unit (one row, a number without its unit means nothing), duration, reference, slugs, the SEO tab, showAuthor.
  const expected: Record<string, string[]> = {
    projects: ['slug', 'areaValue', 'areaUnit', 'duration', 'reference', 'mapPin'],
    guides: ['slug', 'showAuthor', 'tab:SEO'],
    categories: ['slug', 'tab:SEO'],
  }
  const hiddenFor = (slug: string, user: unknown) =>
    walk(payload.collections[slug as CollectionSlug].config.fields).filter((e) => e.condition && !(e.condition as (...a: unknown[]) => unknown)({}, {}, { user })).map((e) => e.key)

  for (const [slug, keys] of Object.entries(expected)) {
    it(`${slug}: the editor misses exactly the advanced fields`, () => expect(hiddenFor(slug, editor)).toEqual(keys))
    it(`${slug}: the admin and server jobs (no user) see every field`, () => {
      expect(hiddenFor(slug, admin)).toEqual([])
      expect(hiddenFor(slug, null)).toEqual([])
    })
  }

  it('a hidden slug still refuses a reserved category slug from an editor', async () => {
    // "Projeler" slugifies to the /projeler route segment.
    await expect(payload.create({ collection: 'categories', data: { name: 'Projeler' }, ...asEditor })).rejects.toMatchObject({ status: 400 })
  })

  it('a hidden slug still refuses an unconvertible slug from an editor', async () => {
    await expect(payload.create({ collection: 'guides', data: { title: `Rehber ${Date.now()}`, slug: '!!!' }, ...asEditor })).rejects.toMatchObject({ status: 400 })
  })

  it('a second project with the same title gets a free slug, since the editor cannot see the slug to fix it', async () => {
    const stamp = Date.now()
    const title = `Aynı Başlık ${stamp}`
    const first = await payload.create({ collection: 'projects', data: { title }, ...asEditor })
    cleanup.push({ collection: 'projects', id: first.id })
    const second = await payload.create({ collection: 'projects', data: { title }, ...asEditor })
    cleanup.push({ collection: 'projects', id: second.id })
    const third = await payload.create({ collection: 'projects', data: { title }, ...asEditor })
    cleanup.push({ collection: 'projects', id: third.id })
    expect([first.slug, second.slug, third.slug]).toEqual([`ayni-baslik-${stamp}`, `ayni-baslik-${stamp}-2`, `ayni-baslik-${stamp}-3`])
    // Saving the first again must not move it off its own slug.
    expect((await payload.update({ collection: 'projects', id: first.id, data: { title, slug: '' }, draft: true, ...asEditor })).slug).toBe(first.slug)
  })

  it('a title held by a project in the trash (#281) also gets a free slug instead of the trash error', async () => {
    const title = `Çöpteki Başlık ${Date.now()}`
    const trashed = await payload.create({ collection: 'projects', data: { title }, ...asEditor })
    cleanup.push({ collection: 'projects', id: trashed.id })
    await payload.update({ collection: 'projects', id: trashed.id, data: { deletedAt: new Date().toISOString() } })
    const fresh = await payload.create({ collection: 'projects', data: { title }, ...asEditor })
    cleanup.push({ collection: 'projects', id: fresh.id })
    expect(fresh.slug).toBe(`${trashed.slug}-2`)
  })

  it('an editor update keeps the hidden values', async () => {
    const project = await payload.create({
      collection: 'projects',
      data: { title: `Gelişmiş ${Date.now()}`, duration: '3 hafta', areaValue: 40, areaUnit: 'm2', mapPin: { lat: 41.1, lng: 29.05 } },
    })
    cleanup.push({ collection: 'projects', id: project.id })
    const saved = await payload.update({ collection: 'projects', id: project.id, data: { city: 'İstanbul' }, draft: true, ...asEditor })
    expect(saved).toMatchObject({ slug: project.slug, duration: '3 hafta', areaValue: 40, areaUnit: 'm2', mapPin: { lat: 41.1, lng: 29.05 }, city: 'İstanbul' })
  })
})
