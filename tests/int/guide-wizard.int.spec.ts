// #297: the guide wizard screen's server side. "Taslağı kaydet" writes the photos the person unticked out of the draft
// and never publishes; publishing happens from the edit screen (the editor's "Yayınla: TR" REST call), which leaves a
// pending EN AI draft off the site.
import { createLocalReq, getPayload, handleEndpoints, type Payload } from 'payload'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { bodyPhotoIds } from '@/ai/wizard/review'
import { WIZARD_QUEUE } from '@/ai/wizard/runs'
import { aiRunSaveEndpoint, aiRunStartEndpoint } from '@/endpoints/aiRuns'
import { routing } from '@/i18n/routing'
import { expectPendingDraftStaysHidden } from './pending-draft'

const stamp = Date.now()
const tr = routing.defaultLocale
let payload: Payload
type U = { id: number; collection: 'users'; role: 'admin' | 'editor'; email: string }
let admin: U
let editor: U
let other: U
let photoId: number
const guideIds: number[] = []
const runIds: number[] = []
const password = 'x-strong-pass'

const user = async (role: U['role'], tag: string): Promise<U> => {
  const u = await payload.create({ collection: 'users', data: { email: `wizard-${tag}-${stamp}@test.local`, password, name: tag, role } })
  return { ...(u as never as U), collection: 'users' }
}
const reqAs = async (u: U | null, extra: Record<string, unknown>) => Object.assign(await createLocalReq({ user: u as never }, payload), extra)
const json = new Headers({ 'content-type': 'application/json' })
const save = async (u: U | null, id: number, body: Record<string, unknown>) =>
  aiRunSaveEndpoint.handler((await reqAs(u, { method: 'POST', headers: json, routeParams: { id: String(id) }, data: body })) as never)

/** A finished wizard run with the test photo offered: the fake model places it in the body and as the cover. */
async function readyRun(u: U, topic: string) {
  const res = await aiRunStartEndpoint.handler((await reqAs(u, { method: 'POST', headers: json, data: { kind: 'wizardGuide', topic, mediaIds: [photoId] } })) as never)
  const { id } = (await res.json()) as { id: number }
  runIds.push(id)
  await payload.jobs.run({ queue: WIZARD_QUEUE, limit: 10 })
  const run = await payload.findByID({ collection: 'ai-runs', id, depth: 0 })
  expect(run.status).toBe('ready')
  const guideId = Number(run.resultRef!.split(':')[1])
  guideIds.push(guideId)
  return { id, guideId }
}
const draftOf = (id: number) => payload.findByID({ collection: 'guides', id, locale: tr, draft: true, depth: 0 })

beforeAll(async () => {
  const { default: config } = await import('@/payload.config')
  payload = await getPayload({ config: await config })
  // Admin first: on an empty DB the first account becomes an admin whatever its role says.
  admin = await user('admin', 'admin')
  editor = await user('editor', 'editor')
  other = await user('editor', 'other')
  const buf = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 90, g: 80, b: 60 } } }).webp().toBuffer()
  const photo = await payload.create({
    collection: 'media',
    locale: tr,
    data: { seoFilename: `wizard-${stamp}`, title: 'Bahçe deck', alt: 'Bahçede iroko deck', caption: 'İroko deck', status: 'approved' } as never,
    file: { data: buf, mimetype: 'image/webp', name: `wizard-${stamp}.webp`, size: buf.length },
    context: { skipAi: true },
  })
  photoId = photo.id
  await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 1000 } })
})

afterAll(async () => {
  await payload.delete({ collection: 'ai-usage', where: { docRef: { in: runIds.map((id) => `ai-runs:${id}`) } } }).catch(() => {})
  await payload.delete({ collection: 'ai-runs', where: { id: { in: runIds } } }).catch(() => {})
  if (guideIds.length) await payload.delete({ collection: 'guides', where: { id: { in: guideIds } } }).catch(() => {})
  await payload.delete({ collection: 'media', id: photoId, trash: true } as never).catch(() => {})
  await payload.delete({ collection: 'users', where: { id: { in: [admin.id, editor.id, other.id] } } })
  await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 10 } })
})

describe('Taslağı kaydet (POST /api/ai/runs/:id/save)', () => {
  it('drops an unticked body photo, keeps the ticked cover, and the guide stays a draft the public cannot read', async () => {
    const { id, guideId } = await readyRun(editor, `Deck yağı ${stamp}`)
    expect(bodyPhotoIds((await draftOf(guideId)).body as never)).toEqual([photoId])

    const res = await save(editor, id, { rejectedPhotoIds: [photoId], rejectCover: false, _status: 'published' })
    expect(res.status, await res.clone().text()).toBe(200)
    expect(await res.json()).toMatchObject({ id: guideId })

    const draft = await draftOf(guideId)
    expect(bodyPhotoIds(draft.body as never)).toEqual([])
    expect(draft.cover).toBe(photoId)
    expect(draft._status).toBe('draft')
    const pub = await payload.find({ collection: 'guides', where: { id: { equals: guideId } }, overrideAccess: false, depth: 0 })
    expect(pub.totalDocs).toBe(0)
  })

  it('an unticked cover is removed; the body photo stays', async () => {
    const { id, guideId } = await readyRun(editor, `Pergola ${stamp}`)
    expect((await save(editor, id, { rejectCover: true })).status).toBe(200)
    const draft = await draftOf(guideId)
    expect(draft.cover ?? null).toBeNull()
    expect(bodyPhotoIds(draft.body as never)).toEqual([photoId])
  })

  it("someone else's run is 403, signed out 401, a run that is not ready 409, a bad body 400", async () => {
    const { id } = await readyRun(editor, `Çit ${stamp}`)
    expect((await save(other, id, {})).status).toBe(403)
    expect((await save(null, id, {})).status).toBe(401)
    expect((await save(editor, id, { rejectedPhotoIds: ['x'] })).status).toBe(400)
    const queued = await payload.create({ collection: 'ai-runs', data: { kind: 'wizardGuide', status: 'queued', input: { topic: 'x' }, user: editor.id } })
    runIds.push(queued.id)
    const busy = await save(editor, queued.id, {})
    expect(busy.status).toBe(409)
    expect(((await busy.json()) as { error: string }).error).toMatch(/hazırlanıyor/i)
  })
})

/** The editor's "Yayınla: TR" after "Evet, yayınla" (PublishSubmit): Payload's form submit, multipart `_payload`, TR only. */
async function pressPublish(id: number, token: string, data: Record<string, unknown>) {
  const { default: config } = await import('@/payload.config')
  const form = new FormData()
  form.append('_payload', JSON.stringify({ ...data, _status: 'published' }))
  const request = new Request(`http://localhost/api/guides/${id}?depth=0&locale=${tr}&publishSpecificLocale=${tr}`, {
    method: 'PATCH',
    headers: { Authorization: `JWT ${token}` },
    body: form,
  })
  return handleEndpoints({ config: await config, request })
}

describe('publishing from the edit screen ("Yayınla: TR", after the confirmation)', () => {
  it('a saved wizard draft goes live in Turkish and the owner gets one e-mail', async () => {
    const env = { key: process.env.RESEND_API_KEY, to: process.env.PUBLISH_NOTIFY_EMAIL }
    process.env.RESEND_API_KEY ||= 're_test'
    process.env.PUBLISH_NOTIFY_EMAIL = 'owner-wizard@test.local'
    const send = vi.spyOn(payload, 'sendEmail').mockResolvedValue(undefined as never)
    try {
      const { id, guideId } = await readyRun(editor, `Yayına giden ${stamp}`)
      expect((await save(editor, id, {})).status).toBe(200)
      expect(send).not.toHaveBeenCalled()
      const { token } = await payload.login({ collection: 'users', data: { email: editor.email, password } })
      const res = await pressPublish(guideId, token!, { title: `Yayına giden ${stamp}` })
      expect(res.status, await res.clone().text()).toBe(200)
      const pub = await payload.find({ collection: 'guides', where: { id: { equals: guideId } }, locale: tr, overrideAccess: false, depth: 0 })
      expect(pub.docs[0]?.title).toBe(`Yayına giden ${stamp}`)
      const mails = send.mock.calls.map((c) => c[0] as { to: string; subject: string })
      expect(mails).toHaveLength(1)
      expect(mails[0]).toMatchObject({ to: 'owner-wizard@test.local' })
      expect(mails[0]!.subject).toContain(`Yayına giden ${stamp}`)
    } finally {
      send.mockRestore()
      if (env.key === undefined) delete process.env.RESEND_API_KEY
      else process.env.RESEND_API_KEY = env.key
      if (env.to === undefined) delete process.env.PUBLISH_NOTIFY_EMAIL
      else process.env.PUBLISH_NOTIFY_EMAIL = env.to
    }
  })

  it('the exact REST call the button makes leaves a pending EN AI draft off the public EN read', async () => {
    const { token } = await payload.login({ collection: 'users', data: { email: editor.email, password } })
    await expectPendingDraftStaysHidden(
      payload,
      async (id) => {
        const res = await pressPublish(id, token!, { title: `Yayın ${stamp}` })
        expect(res.status, await res.clone().text()).toBe(200)
        const live = await payload.findByID({ collection: 'guides', id, locale: tr, draft: false, depth: 0 })
        expect(live.title).toBe(`Yayın ${stamp}`)
      },
      guideIds,
    )
  })
})
