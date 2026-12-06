// #301: the project wizard's server side. "Taslağı kaydet" writes what the person confirmed (a skipped künye stays
// empty) and never publishes; publishing goes through publishDoc, leaves a pending EN AI draft off the site, fills
// media.project for the gallery and mails the owner once.
import { createLocalReq, getPayload, type Payload } from 'payload'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { WIZARD_QUEUE } from '@/ai/wizard/runs'
import { aiRunSaveEndpoint, aiRunStartEndpoint } from '@/endpoints/aiRuns'
import { routing } from '@/i18n/routing'
import { publishDoc } from '@/lib/publish/publishDoc'

const stamp = Date.now()
const tr = routing.defaultLocale
const en = routing.locales.find((l) => l !== tr)!
let payload: Payload
type U = { id: number; collection: 'users'; role: 'admin' | 'editor'; email: string }
let admin: U
let editor: U
let other: U
const photoIds: number[] = []
const projectIds: number[] = []
const runIds: number[] = []

const user = async (role: U['role'], tag: string): Promise<U> => {
  const u = await payload.create({ collection: 'users', data: { email: `pwiz-${tag}-${stamp}@test.local`, password: 'x-strong-pass', name: tag, role } })
  return { ...(u as never as U), collection: 'users' }
}
const reqAs = async (u: U | null, extra: Record<string, unknown> = {}) => Object.assign(await createLocalReq({ user: u as never, locale: tr }, payload), extra)
const json = new Headers({ 'content-type': 'application/json' })
const save = async (u: U, id: number, body: Record<string, unknown>) =>
  aiRunSaveEndpoint.handler((await reqAs(u, { method: 'POST', headers: json, routeParams: { id: String(id) }, data: body })) as never)

/** A finished project run over the four photos: the fake model sources district and area, asks about city and year. */
async function readyRun(u: U) {
  const res = await aiRunStartEndpoint.handler(
    (await reqAs(u, { method: 'POST', headers: json, data: { kind: 'draftProject', narration: "Beykoz'da 40 m² deck yaptık.", mediaIds: photoIds } })) as never,
  )
  expect(res.status).toBe(202)
  const { id } = (await res.json()) as { id: number }
  runIds.push(id)
  await payload.jobs.run({ queue: WIZARD_QUEUE, limit: 10 })
  const run = await payload.findByID({ collection: 'ai-runs', id, depth: 0 })
  expect(run.status).toBe('ready')
  const projectId = Number(run.resultRef!.split(':')[1])
  projectIds.push(projectId)
  return { id, projectId, run }
}
const draftOf = (id: number) => payload.findByID({ collection: 'projects', id, locale: tr, draft: true, depth: 0 })
const mediaProject = async () =>
  (await payload.find({ collection: 'media', where: { id: { in: photoIds } }, depth: 0, pagination: false, sort: 'id' })).docs.map((m) => m.project ?? null)

beforeAll(async () => {
  const { default: config } = await import('@/payload.config')
  payload = await getPayload({ config: await config })
  admin = await user('admin', 'admin')
  editor = await user('editor', 'editor')
  other = await user('editor', 'other')
  // Four photos, the third still pending (karar 91: an unapproved photo may be picked).
  for (let i = 0; i < 4; i++) {
    const buf = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 70 + i, g: 80, b: 60 } } }).webp().toBuffer()
    const photo = await payload.create({
      collection: 'media',
      locale: tr,
      data: { seoFilename: `pwiz-${stamp}-${i}`, title: `Deck ${i}`, alt: `Ahşap deck ${i}`, status: i === 2 ? 'pending' : 'approved' } as never,
      file: { data: buf, mimetype: 'image/webp', name: `pwiz-${stamp}-${i}.webp`, size: buf.length },
      context: { skipAi: true },
    })
    photoIds.push(photo.id)
  }
  await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 1000 } })
})

afterAll(async () => {
  await payload.delete({ collection: 'ai-usage', where: { docRef: { in: runIds.map((id) => `ai-runs:${id}`) } } }).catch(() => {})
  await payload.delete({ collection: 'ai-runs', where: { id: { in: runIds } } }).catch(() => {})
  if (projectIds.length) await payload.delete({ collection: 'projects', where: { id: { in: projectIds } }, trash: true } as never).catch(() => {})
  await payload.delete({ collection: 'media', where: { id: { in: photoIds } }, trash: true } as never).catch(() => {})
  await payload.delete({ collection: 'users', where: { id: { in: [admin.id, editor.id, other.id] } } })
  await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 10 } })
})

describe('Taslağı kaydet for a project run (POST /api/ai/runs/:id/save)', () => {
  it('writes the confirmed künye, leaves the skipped ones empty, keeps the new order and cover, and stays a draft', async () => {
    const { id, projectId, run } = await readyRun(editor)
    // The fake model's city ("İstanbul" from "Beykoz'da"), year (2020) and wood (iroko) are not in the narration: questions.
    expect((run.output as { questions: { field: string }[] }).questions.map((q) => q.field).sort()).toEqual(['city', 'wood', 'year'])

    const gallery = [photoIds[3]!, photoIds[0]!, photoIds[1]!]
    const res = await save(editor, id, {
      facts: { city: null, district: 'Beykoz', year: null, areaValue: 40, areaUnit: 'm2', woodSpecies: [] },
      gallery,
      cover: photoIds[0],
      tags: [],
      _status: 'published',
    })
    expect(res.status, await res.clone().text()).toBe(200)

    const draft = await draftOf(projectId)
    expect(draft._status).toBe('draft')
    expect(draft).toMatchObject({ district: 'Beykoz', areaValue: 40, areaUnit: 'm2', gallery, cover: photoIds[0] })
    expect(draft.city ?? null).toBeNull()
    expect(draft.year ?? null).toBeNull()
    const pub = await payload.find({ collection: 'projects', where: { id: { equals: projectId } }, locale: tr, overrideAccess: false, depth: 0 })
    expect(pub.totalDocs).toBe(0)
    expect(await mediaProject()).toEqual([null, null, null, null])
  })

  it("refuses another editor's run and a photo the draft did not have", async () => {
    const { id } = await readyRun(editor)
    expect((await save(other, id, { facts: {}, gallery: [photoIds[0]], cover: null, tags: [] })).status).toBe(403)
    const res = await save(editor, id, { facts: {}, gallery: [photoIds[0], 999999], cover: null, tags: [] })
    expect(res.status).toBe(400)
  })
})

describe('publishing the saved project (publishDoc, after the confirmation)', () => {
  it('a pending EN AI draft stays off the public EN read; the gallery photos get media.project; the owner gets one e-mail', async () => {
    const env = { key: process.env.RESEND_API_KEY, to: process.env.PUBLISH_NOTIFY_EMAIL }
    process.env.RESEND_API_KEY ||= 're_test'
    process.env.PUBLISH_NOTIFY_EMAIL = 'owner-project@test.local'
    const send = vi.spyOn(payload, 'sendEmail').mockResolvedValue(undefined as never)
    try {
      const { id, projectId } = await readyRun(editor)
      const gallery = [photoIds[0]!, photoIds[1]!, photoIds[2]!]
      expect((await save(editor, id, { facts: { district: 'Beykoz' }, gallery, cover: photoIds[1], tags: [] })).status).toBe(200)
      // An AI translation waiting for review (decision 72): it must not go live with the Turkish publish.
      await payload.update({ collection: 'projects', id: projectId, locale: en, draft: true, data: { title: `[${en}] AI ${stamp}` } })
      expect(send).not.toHaveBeenCalled()

      const published = await publishDoc({ req: await reqAs(editor), collection: 'projects', id: projectId })
      expect(published.ok, published.ok ? '' : published.errors[0]!.description).toBe(true)

      const pubTr = await payload.find({ collection: 'projects', where: { id: { equals: projectId } }, locale: tr, overrideAccess: false, depth: 0 })
      expect(pubTr.totalDocs).toBe(1)
      const pubEn = await payload.find({ collection: 'projects', where: { id: { equals: projectId } }, locale: en, fallbackLocale: false, draft: false, overrideAccess: false, depth: 0 })
      expect(pubEn.docs[0]?.title ?? null).toBeNull()
      // Gallery photos point at the project; the one left out of the gallery does not.
      expect(await mediaProject()).toEqual([projectId, projectId, projectId, null])
      const mails = send.mock.calls.map((c) => c[0] as { to: string; subject: string })
      expect(mails).toHaveLength(1)
      expect(mails[0]).toMatchObject({ to: 'owner-project@test.local' })
    } finally {
      send.mockRestore()
      if (env.key === undefined) delete process.env.RESEND_API_KEY
      else process.env.RESEND_API_KEY = env.key
      if (env.to === undefined) delete process.env.PUBLISH_NOTIFY_EMAIL
      else process.env.PUBLISH_NOTIFY_EMAIL = env.to
    }
  })

  it('a photo already linked to another project keeps its link', async () => {
    const { id, projectId } = await readyRun(editor)
    const elsewhere = projectIds[0]!
    await payload.update({ collection: 'media', id: photoIds[3]!, data: { project: elsewhere }, depth: 0, context: { skipAi: true } })
    expect((await save(editor, id, { facts: {}, gallery: [photoIds[3]!], cover: null, tags: [] })).status).toBe(200)
    const published = await publishDoc({ req: await reqAs(editor), collection: 'projects', id: projectId })
    expect(published.ok).toBe(true)
    const m = await payload.findByID({ collection: 'media', id: photoIds[3]!, depth: 0 })
    expect(m.project).toBe(elsewhere)
  })
})
