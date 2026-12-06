// #380 (decision 98): the editor's "Yayınla: TR" (where both wizards send the draft) publishes through publishDoc, via
// PATCH /api/<collection>/:id/publish with the form's multipart `_payload`. Same rules as publishDoc: only TR, a pending
// EN draft stays off the site, one publish e-mail, and another language is refused.
import { getPayload, handleEndpoints, type Payload } from 'payload'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import { routing } from '@/i18n/routing'
import config from '@/payload.config'

import { expectPendingDraftStaysHidden } from './pending-draft'

let payload: Payload
let send: MockInstance
let token: string
const stamp = Date.now()
const guides: number[] = []
const categories: number[] = []
const users: number[] = []
const env = { ...process.env }
const tr = routing.defaultLocale
const other = routing.locales.find((l) => l !== tr)!

beforeAll(async () => {
  payload = await getPayload({ config: await config })
  process.env.RESEND_API_KEY ||= 're_test'
  process.env.PUBLISH_NOTIFY_EMAIL = 'owner-publish@test.local'
  // The first account always becomes admin (Users hook): make sure the editor is not the first.
  if (!(await payload.count({ collection: 'users' })).totalDocs)
    users.push((await payload.create({ collection: 'users', data: { email: `pe-ad-${stamp}@example.test`, password: `P-${stamp}-a` } })).id)
  const email = `pe-ed-${stamp}@example.test`
  users.push((await payload.create({ collection: 'users', data: { email, password: `P-${stamp}-e`, role: 'editor' } })).id)
  token = (await payload.login({ collection: 'users', data: { email, password: `P-${stamp}-e` } })).token!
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
  for (const id of guides) await payload.delete({ collection: 'guides', id }).catch(() => {})
  for (const id of categories) await payload.delete({ collection: 'categories', id }).catch(() => {})
  for (const id of users) await payload.delete({ collection: 'users', id }).catch(() => {})
})

/** What the admin Form sends: multipart with the fields as JSON in `_payload` (PublishAllButton's submit). */
async function pressPublish(id: number, locale: string, data: Record<string, unknown> = {}) {
  const body = new FormData()
  body.append('_payload', JSON.stringify({ ...data, _status: 'published' }))
  const request = new Request(`http://localhost/api/guides/${id}/publish?depth=0&locale=${locale}&publishSpecificLocale=${locale}`, {
    method: 'PATCH',
    headers: { Authorization: `JWT ${token}` },
    body,
  })
  return handleEndpoints({ config: await config, request })
}
const publicGuide = async (id: number, locale: string) =>
  (await payload.find({ collection: 'guides', locale: locale as 'tr', fallbackLocale: false, draft: false, overrideAccess: false, depth: 0, where: { id: { equals: id } } })).docs[0]
const draftGuide = async (title: string) => {
  const g = await payload.create({ collection: 'guides', locale: tr, draft: true, data: { title } })
  guides.push(g.id)
  return g
}

describe('PATCH /api/guides/:id/publish (editor "Yayınla: TR")', () => {
  it('publishes TR with the edits the form sent, answers like Payload REST and sends one e-mail', async () => {
    const g = await draftGuide(`Uç nokta ${stamp}`)
    const res = await pressPublish(g.id, tr, { title: `Uç nokta düzeltilmiş ${stamp}` })

    expect(res.status, await res.clone().text()).toBe(200)
    const json = (await res.json()) as { doc: { id: number; _status: string }; message: string }
    expect(json.doc.id).toBe(g.id)
    expect(json.doc._status).toBe('published')
    expect(json.message).toBe('Yayınlandı.')
    // The unsaved edit in the form is what goes live, not the older saved draft.
    expect((await publicGuide(g.id, tr))?.title).toBe(`Uç nokta düzeltilmiş ${stamp}`)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('answers at depth 0 like the REST call it replaces (relations stay ids in the form)', async () => {
    const c = await payload.create({ collection: 'categories', locale: tr, data: { name: `Uç nokta kategori ${stamp}`, slug: `uc-nokta-kategori-${stamp}` } as never, context: { skipAi: true } })
    categories.push(c.id)
    const g = await draftGuide(`Uç nokta ilişki ${stamp}`)
    const res = await pressPublish(g.id, tr, { relatedCategories: [c.id] })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { doc: { relatedCategories: unknown[] } }).doc.relatedCategories).toEqual([c.id])
  })

  it('a pending EN draft stays off the public site', async () => {
    await expectPendingDraftStaysHidden(payload, async (id) => expect((await pressPublish(id, tr)).status).toBe(200), guides)
  })

  it('another language is refused with publishDoc\'s message and nothing is published', async () => {
    const g = await draftGuide(`Uç nokta EN ${stamp}`)
    await payload.update({ collection: 'guides', id: g.id, locale: other, draft: true, data: { title: `[${other}] ${stamp}` } })

    const res = await pressPublish(g.id, other)

    expect(res.status).toBe(403)
    expect(((await res.json()) as { message: string }).message).toBe('Bu dili yayınlama yetkiniz yok.')
    expect(await publicGuide(g.id, other)).toBeUndefined()
    expect(send).not.toHaveBeenCalled()
  })

  it('a missing required field comes back as a field error the form can mark', async () => {
    const g = await draftGuide(`Uç nokta boş ${stamp}`)
    const res = await pressPublish(g.id, tr, { title: '' })

    expect(res.status).toBe(400)
    const json = (await res.json()) as { errors: { message: string; data?: { errors?: { path: string }[] } }[] }
    expect(json.errors[0]?.data?.errors?.map((e) => e.path)).toContain('title')
    expect(await publicGuide(g.id, tr)).toBeUndefined()
  })

  it('a document another user holds the lock on is refused (423) and nothing is published, like the REST call', async () => {
    const g = await draftGuide(`Uç nokta kilitli ${stamp}`)
    const holder = await payload.create({ collection: 'users', data: { email: `pe-lock-${stamp}@example.test`, password: `P-${stamp}-l`, role: 'admin' } as never })
    users.push(holder.id)
    await payload.create({ collection: 'payload-locked-documents', data: { document: { relationTo: 'guides', value: g.id }, user: { relationTo: 'users', value: holder.id } } as never })

    const res = await pressPublish(g.id, tr, { title: `Uç nokta kilit üstüne ${stamp}` })

    expect(res.status).toBe(423)
    expect(((await res.json()) as { message: string }).message).toBe('Bu kaydı şu anda başka bir kullanıcı düzenliyor.')
    expect(await publicGuide(g.id, tr)).toBeUndefined()
    expect(send).not.toHaveBeenCalled()
  })

  it('without a session it is 401', async () => {
    const g = await draftGuide(`Uç nokta oturumsuz ${stamp}`)
    const request = new Request(`http://localhost/api/guides/${g.id}/publish?locale=${tr}`, { method: 'PATCH' })
    expect((await handleEndpoints({ config: await config, request })).status).toBe(401)
  })
})
