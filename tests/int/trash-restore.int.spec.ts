// #283 (decisions 92, 93): restoring from the trash gives back the doc exactly as it was before (column-only seam, no
// re-save): a published doc is live again, a draft stays a draft, a pending EN AI draft stays off the site, and the owner
// is told when something goes live again. A slug held by a trashed doc gets a Turkish message, not the DB's error.
import { createLocalReq, docAccessOperation, getPayload, handleEndpoints, type Payload } from 'payload'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import { routing } from '@/i18n/routing'
import { availableSlug } from '@/lib/slug'
import { moveToTrash } from '@/lib/trash/move'
import { restoreFromTrash } from '@/lib/trash/restore'
import config from '@/payload.config'

import { expectPendingDraftStaysHidden } from './pending-draft'

vi.mock('next/cache', async (orig) => ({ ...(await orig<typeof import('next/cache')>()), unstable_cache: (fn: () => unknown) => fn }))

type Drafted = 'projects' | 'guides' | 'pages' | 'regions' | 'categories'
let payload: Payload
let send: MockInstance
const stamp = Date.now()
const tr = routing.defaultLocale
const env = { ...process.env }
const created: { collection: Drafted | 'users'; id: number }[] = []
const guideIds: number[] = []
const users: Record<'admin' | 'editor', { id: number; token: string }> = { admin: { id: 0, token: '' }, editor: { id: 0, token: '' } }

const rest = async (who: 'admin' | 'editor' | null, method: string, url: string, body?: unknown) => {
  const res = await handleEndpoints({
    config,
    request: new Request(`http://localhost:3000/api${url}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      headers: { 'Content-Type': 'application/json', ...(who ? { Authorization: `JWT ${users[who].token}` } : {}) },
    }),
  })
  return { status: res.status, json: (await res.json()) as Record<string, unknown> }
}
const userOf = async (who: 'admin' | 'editor') => payload.findByID({ collection: 'users', id: users[who].id, depth: 0 })
const reqAs = async (who: 'admin' | 'editor' | null) => createLocalReq({ user: who ? ((await userOf(who)) as never) : undefined, locale: tr }, payload)

let n = 0
const titleField: Record<Drafted, 'title' | 'name'> = { projects: 'title', guides: 'title', pages: 'title', regions: 'name', categories: 'name' }
async function doc(collection: Drafted, status: 'published' | 'draft' = 'published') {
  const k = `${stamp}-${++n}`
  const d = await payload.create({ collection, locale: tr, data: { [titleField[collection]]: `Geri ${collection} ${k}`, slug: `geri-${collection}-${k}`, _status: status } as never, context: { skipAi: true } })
  created.push({ collection, id: d.id })
  return d as unknown as { id: number; slug: string }
}
const trash = async (collection: Drafted, id: number) => {
  const r = await moveToTrash({ req: await createLocalReq({}, payload), collection, id })
  if (!r.ok) throw new Error(JSON.stringify(r.errors))
}
const restore = async (collection: Drafted, id: number, who: 'admin' | 'editor' = 'editor') => {
  const r = await restoreFromTrash({ req: await reqAs(who), collection, id })
  if (!r.ok) throw new Error(JSON.stringify(r.errors))
  return r.value
}
/** What the public sees: the published row, through access (no trash, published only). */
const publicDoc = async (collection: Drafted, id: number) =>
  (await payload.find({ collection, locale: tr, overrideAccess: false, depth: 0, where: { id: { equals: id } } })).docs[0] as { _status?: string } | undefined
const mails = () => send.mock.calls.map((c) => c[0] as { subject: string })

beforeAll(async () => {
  payload = await getPayload({ config: await config })
  process.env.RESEND_API_KEY ||= 're_test'
  process.env.PUBLISH_NOTIFY_EMAIL = 'owner-restore@test.local'
  for (const role of ['admin', 'editor'] as const) {
    const email = `restore-${role}-${stamp}@example.test`
    const password = `P-${stamp}-${role}`
    const u = await payload.create({ collection: 'users', data: { email, password, role } as never })
    created.push({ collection: 'users', id: u.id })
    users[role] = { id: u.id, token: (await payload.login({ collection: 'users', data: { email, password } })).token! }
  }
})
beforeEach(() => {
  send?.mockRestore()
  send = vi.spyOn(payload, 'sendEmail').mockResolvedValue(undefined as never)
})
afterAll(async () => {
  send?.mockRestore()
  for (const k of ['RESEND_API_KEY', 'PUBLISH_NOTIFY_EMAIL'] as const) {
    if (env[k] === undefined) delete process.env[k]
    else process.env[k] = env[k]
  }
  for (const id of guideIds) await payload.delete({ collection: 'guides', id, trash: true } as never).catch(() => {})
  for (const { collection, id } of created.reverse()) await payload.delete({ collection, id, trash: true } as never).catch(() => {})
})

describe.each(['projects', 'guides', 'pages', 'regions', 'categories'] as const)('%s: restore gives back the pre-trash state', (collection) => {
  it('a published doc is published again; a draft stays a draft', async () => {
    const live = await doc(collection, 'published')
    const draft = await doc(collection, 'draft')
    await trash(collection, live.id)
    await trash(collection, draft.id)
    expect(await publicDoc(collection, live.id)).toBeUndefined()

    await restore(collection, live.id)
    await restore(collection, draft.id)

    expect((await publicDoc(collection, live.id))?._status).toBe('published')
    expect(await publicDoc(collection, draft.id)).toBeUndefined()
    const back = await payload.findByID({ collection, id: draft.id, draft: true, depth: 0 })
    expect([back._status, back.deletedAt ?? null]).toEqual(['draft', null])
  })
})

describe('restore and the publish rules (PLAN §15.3)', () => {
  it('a pending EN AI draft stays off the site; the owner is told the TR page is live again', async () => {
    await expectPendingDraftStaysHidden(
      payload,
      async (id) => {
        await trash('guides', id)
        send.mockClear()
        await restore('guides', id)
      },
      guideIds,
    )
    expect(mails()).toHaveLength(1)
    expect(mails()[0]!.subject).toMatch(/^Yayınlandı: Yazı — Bekleyen .* \(Türkçe\)$/)
  })

  it('restoring a draft sends nothing; restoring a doc that is not in the trash changes nothing and sends nothing', async () => {
    const draft = await doc('guides', 'draft')
    await trash('guides', draft.id)
    await restore('guides', draft.id)
    const live = await doc('guides', 'published')
    send.mockClear()
    await restore('guides', live.id)
    expect(mails()).toEqual([])
    expect((await publicDoc('guides', live.id))?._status).toBe('published')
  })

  it('an unknown id is Trash.NotFound', async () => {
    const r = await restoreFromTrash({ req: await reqAs('editor'), collection: 'guides', id: 2_000_000_000 })
    expect(r.ok ? null : r.errors[0]?.code).toBe('Trash.NotFound')
  })
})

describe('POST /api/<collection>/:id/restore (decisions 92, 93)', () => {
  it('editor: 200, the doc is back and published; anonymous: 401; unknown id: 404', async () => {
    const d = await doc('projects')
    await trash('projects', d.id)
    expect((await rest(null, 'POST', `/projects/${d.id}/restore`)).status).toBe(401)
    expect((await rest('editor', 'POST', `/projects/2000000000/restore`)).status).toBe(404)
    expect(await publicDoc('projects', d.id)).toBeUndefined()

    expect((await rest('editor', 'POST', `/projects/${d.id}/restore`)).status).toBe(200)
    expect((await publicDoc('projects', d.id))?._status).toBe('published')
  })

  it("decision 93: Payload's Restore button is hidden from the editor on a trashed doc (no save permission), the admin keeps it", async () => {
    const d = await doc('guides')
    await trash('guides', d.id)
    const trashed = await payload.findByID({ collection: 'guides', id: d.id, trash: true, depth: 0 })
    // As Payload's hasSavePermission reads it: sanitized permissions drop a false entry.
    const canSave = async (who: 'admin' | 'editor', data: unknown) =>
      Boolean((await docAccessOperation({ id: d.id, collection: payload.collections.guides, data: data as never, req: await reqAs(who) })).update)
    expect(await canSave('editor', trashed)).toBe(false)
    expect(await canSave('admin', trashed)).toBe(true)

    await restore('guides', d.id)
    expect(await canSave('editor', await payload.findByID({ collection: 'guides', id: d.id, depth: 0 }))).toBe(true)
  })

  it('decision 93 on the server: an editor PATCH ?trash=true on a trashed doc is refused and changes nothing; the admin may', async () => {
    const d = await doc('guides')
    await trash('guides', d.id)
    const title = `Değişti ${stamp}`
    expect((await rest('editor', 'PATCH', `/guides/${d.id}?trash=true&locale=${tr}&draft=true`, { title })).status).toBe(403)
    const after = await payload.findByID({ collection: 'guides', id: d.id, trash: true, draft: true, locale: tr, depth: 0 })
    expect(after.title).not.toBe(title)
    expect((await rest('admin', 'PATCH', `/guides/${d.id}?trash=true&locale=${tr}&draft=true`, { title })).status).toBe(200)
  })
})

describe('slug held by a doc in the trash', () => {
  it('a new doc with that slug gets a Turkish message naming the trashed doc and its trash link', async () => {
    const old = await doc('guides')
    await trash('guides', old.id)
    const res = await rest('editor', 'POST', `/guides?locale=${tr}&draft=true`, { title: `Yeni ${stamp}`, slug: old.slug })
    expect(res.status).toBe(400)
    const message = JSON.stringify(res.json)
    expect(message).toContain(`Bu adres çöp kutusundaki ‘Geri guides ${old.slug.replace('geri-guides-', '')}’ kaydında. Geri yükleyin ya da başka bir ad seçin.`)
    expect(message).toContain(`/admin/collections/guides/trash/${old.id}`)
  })

  it('availableSlug counts the trashed slug and suggests -2', async () => {
    const old = await doc('projects')
    await trash('projects', old.id)
    const r = await availableSlug({ req: await reqAs('editor'), collection: 'projects', locale: tr, base: old.slug })
    expect(r.ok ? r.value : r.errors).toBe(`${old.slug}-2`)
  })
})
