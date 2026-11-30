// #265: every programmatic publish goes through publishDoc (only the active language), and an editor can publish
// nothing but Turkish (decisions 72, 86): not every language at once, not one other language, not by REST or bulk.
import { createLocalReq, getPayload, handleEndpoints, type CollectionSlug, type Payload } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { routing } from '@/i18n/routing'
import { publishDoc } from '@/lib/publish/publishDoc'
import config from '@/payload.config'

import { expectPendingDraftStaysHidden } from './pending-draft'

let payload: Payload
const stamp = Date.now()
const ids: number[] = []
const admin = { id: 900_011, role: 'admin', collection: 'users', email: 'admin@example.test' } as never
const editor = { id: 900_012, role: 'editor', collection: 'users', email: 'editor@example.test' } as never
const tr = routing.defaultLocale
const other = routing.locales.find((l) => l !== tr)!
const forbidden = { status: 403 }

beforeAll(async () => {
  payload = await getPayload({ config: await config })
})
afterAll(async () => {
  for (const id of ids) await payload.delete({ collection: 'guides', id }).catch(() => {})
})

const reqFor = (user: unknown, locale?: string) => createLocalReq({ user: user as never, ...(locale ? { locale } : {}) }, payload)
const publicTitle = async (id: number, locale: string) =>
  (await payload.find({ collection: 'guides', locale: locale as 'tr', fallbackLocale: false, draft: false, overrideAccess: false, depth: 0, where: { id: { equals: id } } })).docs[0]?.title ?? null
const guideWithOtherDraft = async () => {
  const n = ids.length
  const g = await payload.create({ collection: 'guides', locale: tr, data: { title: `Yayın ${stamp} ${n}`, _status: 'published' } })
  ids.push(g.id)
  const otherTitle = `[${other}] ${stamp} ${n}`
  await payload.update({ collection: 'guides', id: g.id, locale: other, draft: true, data: { title: otherTitle } })
  return { id: g.id, title: g.title, otherTitle }
}

describe('publishDoc', () => {
  it('editor publishes TR: the pending EN draft stays off the public site', async () => {
    await expectPendingDraftStaysHidden(payload, async (id) => {
      const res = await publishDoc({ req: await reqFor(editor, tr), collection: 'guides', id, data: { excerpt: `TR ${stamp}` } })
      expect(res.ok).toBe(true)
    }, ids)
  })

  it('without req.locale it publishes the default language only', async () => {
    await expectPendingDraftStaysHidden(payload, async (id) => {
      const req = await reqFor(editor)
      req.locale = undefined as never
      expect((await publishDoc({ req, collection: 'guides', id })).ok).toBe(true)
    }, ids)
  })

  it('admin with req.locale=en publishes only EN', async () => {
    const g = await guideWithOtherDraft()
    await payload.update({ collection: 'guides', id: g.id, locale: tr, draft: true, data: { title: `TR taslak ${stamp}` } })

    const res = await publishDoc({ req: await reqFor(admin, other), collection: 'guides', id: g.id })

    expect(res.ok).toBe(true)
    expect(await publicTitle(g.id, other)).toBe(g.otherTitle)
    expect(await publicTitle(g.id, tr)).toBe(g.title) // the newer TR draft is not published
  })

  it('editor with req.locale=en is refused (Publish.Forbidden) and EN stays unpublished', async () => {
    const g = await guideWithOtherDraft()
    const res = await publishDoc({ req: await reqFor(editor, other), collection: 'guides', id: g.id })
    expect(res.ok).toBe(false)
    expect(!res.ok && res.errors[0]?.code).toBe('Publish.Forbidden')
    expect(await publicTitle(g.id, other)).toBeNull()
  })

  it('an unknown locale (e.g. "all") is refused before any write', async () => {
    const g = await guideWithOtherDraft()
    const res = await publishDoc({ req: await reqFor(admin, 'all'), collection: 'guides', id: g.id })
    expect(!res.ok && res.errors[0]?.code).toBe('Publish.InvalidLocale')
    expect(await publicTitle(g.id, other)).toBeNull()
  })

  it('a missing document is Publish.NotFound', async () => {
    const res = await publishDoc({ req: await reqFor(admin, tr), collection: 'guides', id: 2_000_000_000 })
    expect(!res.ok && res.errors[0]?.code).toBe('Publish.NotFound')
  })
})

describe('editor cannot publish every language', () => {
  const asEditor = { overrideAccess: false, user: editor } as const

  it('a publish without publishSpecificLocale (the "Tüm dilleri yayınla" request) is 403', async () => {
    const g = await guideWithOtherDraft()
    await expect(payload.update({ collection: 'guides', id: g.id, locale: tr, data: { _status: 'published' }, ...asEditor })).rejects.toMatchObject(forbidden)
    expect(await publicTitle(g.id, other)).toBeNull()
  })

  it('a non-draft save without _status (publishes every language) is 403; unpublishing is allowed', async () => {
    const g = await guideWithOtherDraft()
    await expect(payload.update({ collection: 'guides', id: g.id, locale: tr, data: { excerpt: 'x' }, ...asEditor })).rejects.toMatchObject(forbidden)
    const u = await payload.update({ collection: 'guides', id: g.id, locale: tr, data: { _status: 'draft' }, ...asEditor })
    expect(u._status).toBe('draft')
  })

  it('the list view bulk publish (draft=true + _status published, no publishSpecificLocale) is 403', async () => {
    const g = await guideWithOtherDraft()
    await expect(
      payload.update({ collection: 'guides', where: { id: { equals: g.id } }, locale: tr, draft: true, data: { _status: 'published' }, ...asEditor }),
    ).rejects.toMatchObject(forbidden)
    expect(await publicTitle(g.id, other)).toBeNull()
  })

  it('local API bulk publish naming TR while req.locale is another language is 403 (bulk update publishes req.locale)', async () => {
    const g = await guideWithOtherDraft()
    await expect(
      payload.update({ collection: 'guides', where: { id: { equals: g.id } }, locale: other, publishSpecificLocale: tr, data: { _status: 'published' }, ...asEditor }),
    ).rejects.toMatchObject(forbidden)
    expect(await publicTitle(g.id, other)).toBeNull()
  })

  it('a system write with an editor req and overrideAccess: true is not limited (decision 70 hero publish)', async () => {
    const g = await guideWithOtherDraft()
    const u = await payload.update({ collection: 'guides', id: g.id, locale: tr, data: { excerpt: 'sistem' }, user: editor, overrideAccess: true })
    expect(u.excerpt).toBe('sistem')
  })

  it('creating a published doc in another language is 403; in TR it is allowed', async () => {
    await expect(payload.create({ collection: 'guides', locale: other, data: { title: `${other} ${stamp}`, _status: 'published' }, ...asEditor })).rejects.toMatchObject(forbidden)
    const g = await payload.create({ collection: 'guides', locale: tr, data: { title: `TR yeni ${stamp}`, _status: 'published' }, ...asEditor })
    ids.push(g.id)
    expect(g._status).toBe('published')
  })

  it('the homepage (always every language) is not published by an editor', async () => {
    await expect(payload.updateGlobal({ slug: 'homepage', locale: tr, publishSpecificLocale: tr, data: { _status: 'published' }, ...asEditor })).rejects.toMatchObject(forbidden)
  })

  // A real editor account and REST calls with its token: the path the admin UI takes.
  const rest = async (method: string, path: string, body?: unknown) => {
    // The first account always becomes admin (Users hook): make sure ours is not the first.
    const seat = (await payload.count({ collection: 'users' })).totalDocs
      ? undefined
      : await payload.create({ collection: 'users', data: { email: `pub-ad-${stamp}@example.test`, password: `P-${stamp}-a` } })
    const email = `pub-ed-${stamp}-${ids.length}@example.test`
    const user = await payload.create({ collection: 'users', data: { email, password: `P-${stamp}-r`, role: 'editor' } })
    try {
      expect(user.role).toBe('editor')
      const { token } = await payload.login({ collection: 'users', data: { email, password: `P-${stamp}-r` } })
      const request = new Request(`http://localhost/api${path}`, {
        method,
        headers: { Authorization: `JWT ${token}`, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      })
      const res = await handleEndpoints({ config: await config, request })
      return { status: res.status, text: await res.text() }
    } finally {
      await payload.delete({ collection: 'users', id: user.id })
      if (seat) await payload.delete({ collection: 'users', id: seat.id })
    }
  }

  it('REST: PATCH without publishSpecificLocale is 403 for an editor', async () => {
    const g = await guideWithOtherDraft()
    const res = await rest('PATCH', `/guides/${g.id}?locale=${tr}`, { _status: 'published' })
    expect(res.status, res.text).toBe(403)
    expect(await publicTitle(g.id, other)).toBeNull()
  })

  it('restoring a version (it writes every language) is 403 unless restored as a draft', async () => {
    await expectPendingDraftStaysHidden(payload, async (id) => {
      // The newest version holds the pending EN draft; restoring it as published would put that draft live.
      const v = (await payload.findVersions({ collection: 'guides', where: { parent: { equals: id } }, sort: '-updatedAt', limit: 1, depth: 0 })).docs[0]!
      await expect(payload.restoreVersion({ collection: 'guides', id: v.id, ...asEditor })).rejects.toMatchObject(forbidden)
      expect((await rest('POST', `/guides/versions/${v.id}`)).status).toBe(403)
      // The local API cannot pass `draft` to a restore; the admin's "restore as draft" sends ?draft=true.
      const asDraft = await rest('POST', `/guides/versions/${v.id}?draft=true`)
      expect(asDraft.status, asDraft.text).toBe(200)
    }, ids)
  })

  it('every drafts-enabled collection and global carries the guard', async () => {
    const c = await config
    const missing = [...c.collections, ...c.globals]
      .filter((e) => e.versions && e.versions.drafts)
      .filter((e) => !(e.hooks?.beforeOperation ?? []).some((h) => h.name === 'editorPublishesDefaultLocaleOnly'))
      .map((e) => e.slug as CollectionSlug)
    expect(missing).toEqual([])
  })
})
