// #299: "Fotoğraflardan proje" against the fake model (AI_FAKE_PROVIDER=1). The job makes a project draft the public never
// reads; the künye holds only what the narration says (the rest comes back as questions); media.project stays empty;
// testimonial and price never get written; vision sees at most 6 of the picked photos.
import { createLocalReq, getPayload, type Payload } from 'payload'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { fakeCalls } from '@/ai/fake'
import { WIZARD_QUEUE } from '@/ai/wizard/runs'
import { aiRunStartEndpoint, aiRunStatusEndpoint } from '@/endpoints/aiRuns'

const stamp = Date.now()
let payload: Payload
type U = { id: number; collection: 'users'; role: 'admin' | 'editor'; email: string }
let editor: U
let admin: U
const photoIds: number[] = []
let categoryA: number
let categoryB: number
const tagIds: number[] = []
let irokoId: number
let trashedId: number
const projectIds: number[] = []
const runIds: number[] = []

const user = async (role: U['role'], tag: string): Promise<U> => {
  const u = await payload.create({ collection: 'users', data: { email: `ai-project-${tag}-${stamp}@test.local`, password: 'x-strong-pass', name: tag, role } })
  return { ...(u as never as U), collection: 'users' }
}
const reqAs = async (u: U | null, extra: Record<string, unknown>) => Object.assign(await createLocalReq({ user: u as never }, payload), extra)
const start = async (u: U, body: Record<string, unknown>) =>
  aiRunStartEndpoint.handler((await reqAs(u, { method: 'POST', headers: new Headers({ 'content-type': 'application/json' }), data: body })) as never)
const status = async (u: U | null, id: number) => aiRunStatusEndpoint.handler((await reqAs(u, { method: 'GET', routeParams: { id: String(id) } })) as never)
const runQueue = () => payload.jobs.run({ queue: WIZARD_QUEUE, limit: 10 })

beforeAll(async () => {
  const { default: config } = await import('@/payload.config')
  payload = await getPayload({ config: await config })
  admin = await user('admin', 'admin')
  editor = await user('editor', 'editor')
  categoryA = (await payload.create({ collection: 'categories', locale: 'tr', data: { name: `Deck ${stamp}`, slug: `deck-p-${stamp}` } as never })).id
  categoryB = (await payload.create({ collection: 'categories', locale: 'tr', data: { name: `Pergola ${stamp}`, slug: `pergola-p-${stamp}` } as never })).id
  for (const [name, axis] of [[`Havuz ${stamp}`, 'setting'], [`Doğal ${stamp}`, 'finish']] as const)
    tagIds.push((await payload.create({ collection: 'tags', locale: 'tr', data: { name, axis } as never })).id)
  const existing = await payload.find({ collection: 'tags', locale: 'tr', where: { and: [{ axis: { equals: 'wood' } }, { name: { equals: 'İroko' } }] }, depth: 0, limit: 1 })
  irokoId = existing.docs[0]?.id ?? (await payload.create({ collection: 'tags', locale: 'tr', data: { name: 'İroko', axis: 'wood' } as never })).id
  if (!existing.docs[0]) tagIds.push(irokoId)
  // Seven photos: the first two carry categories/tags; one is still pending (karar 91: unapproved photos may be picked).
  for (let i = 0; i < 7; i++) {
    const buf = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 90 + i, g: 80, b: 60 } } }).webp().toBuffer()
    const photo = await payload.create({
      collection: 'media',
      locale: 'tr',
      data: {
        seoFilename: `ai-project-${stamp}-${i}`,
        title: `Deck ${i}`,
        alt: `Ahşap deck ${i}`,
        status: i === 2 ? 'pending' : 'approved',
        ...(i === 0 ? { category: categoryB, tags: [tagIds[1]] } : {}),
        ...(i === 1 ? { category: categoryA, tags: [tagIds[0], tagIds[1]] } : {}),
      } as never,
      file: { data: buf, mimetype: 'image/webp', name: `ai-project-${stamp}-${i}.webp`, size: buf.length },
      context: { skipAi: true },
    })
    photoIds.push(photo.id)
  }
  // An eighth photo goes to the trash: picked or not, it never reaches the model or the draft (docs/PLAN.md §15.3).
  const buf = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 10, g: 10, b: 10 } } }).webp().toBuffer()
  trashedId = (
    await payload.create({
      collection: 'media',
      locale: 'tr',
      data: { seoFilename: `ai-project-${stamp}-trash`, title: 'Çöpteki', alt: 'Çöpteki deck', status: 'approved' } as never,
      file: { data: buf, mimetype: 'image/webp', name: `ai-project-${stamp}-trash.webp`, size: buf.length },
      context: { skipAi: true },
    })
  ).id
  await payload.update({ collection: 'media', id: trashedId, data: { deletedAt: new Date().toISOString() } as never, context: { skipAi: true } })
  await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 1000 } })
})

afterAll(async () => {
  await payload.delete({ collection: 'ai-usage', where: { docRef: { in: runIds.map((id) => `ai-runs:${id}`) } } }).catch(() => {})
  await payload.delete({ collection: 'ai-runs', where: { id: { in: runIds } } }).catch(() => {})
  if (projectIds.length) await payload.delete({ collection: 'projects', where: { id: { in: projectIds } } }).catch(() => {})
  await payload.delete({ collection: 'media', where: { id: { in: [...photoIds, trashedId] } }, trash: true } as never).catch(() => {})
  await payload.delete({ collection: 'tags', where: { id: { in: tagIds } } }).catch(() => {})
  await payload.delete({ collection: 'categories', where: { id: { in: [categoryA, categoryB] } } }).catch(() => {})
  await payload.delete({ collection: 'users', where: { id: { in: [admin.id, editor.id] } } })
  await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 10 } })
})

describe('draftProject run (#299)', () => {
  it('makes a project draft from the picked photos; künye only from the narration; media.project stays empty', async () => {
    // Picked newest first: the gallery must keep this order, not the database's.
    const picked = [...photoIds].reverse()
    const before = fakeCalls.length
    const res = await start(editor, { kind: 'draftProject', narration: `Beykoz'da 40 m² iroko deck yaptık ${stamp}.`, mediaIds: [trashedId, ...picked], _status: 'published' })
    expect(res.status).toBe(202)
    const { id } = (await res.json()) as { id: number }
    runIds.push(id)
    await runQueue()

    const body = (await (await status(editor, id)).json()) as { status: string; result: { collection: string; id: number } }
    expect(body.status).toBe('ready')
    expect(body.result.collection).toBe('projects')
    projectIds.push(body.result.id)

    // Vision: one call, with the first 6 picked photos as files (karar 91).
    const calls = fakeCalls.slice(before).filter((c) => c.task === 'draftProject')
    expect(calls.map((c) => c.files)).toEqual([6])

    const draft = await payload.findByID({ collection: 'projects', id: body.result.id, locale: 'tr', draft: true, depth: 0 })
    expect(draft._status).toBe('draft')
    expect(draft.title).toBe(`Proje: ${picked.length} fotoğraf`)
    expect(draft.gallery).toEqual(picked)
    expect(draft.cover).toBe(picked[1])
    // Picked order is 6,5,…,1,0: photo 1 (category A) comes before photo 0 (category B).
    expect(draft.categories).toEqual([categoryA, categoryB])
    expect(draft.tags).toEqual([tagIds[0], tagIds[1]])
    // Narration "Beykoz'da 40 m² iroko": district, area and wood are written; the fake's invented year and its city
    // ("İstanbul" from "Beykoz'da") are not.
    expect([draft.district, draft.areaValue, draft.areaUnit, draft.woodSpecies]).toEqual(['Beykoz', 40, 'm2', [irokoId]])
    expect(draft.year ?? null).toBeNull()
    expect(draft.city ?? null).toBeNull()
    // Testimonial and price never come from the model (the fake sent both).
    expect(draft.testimonial?.quote ?? null).toBeNull()
    expect(draft.testimonial?.author ?? null).toBeNull()
    expect(JSON.stringify(draft)).not.toContain('50.000')
    expect(JSON.stringify(draft.story)).toContain(String(stamp))

    // The run carries the checked künye and the questions for the wizard screen.
    const run = await payload.findByID({ collection: 'ai-runs', id, depth: 0 })
    const out = run.output as { facts: Record<string, { source: string }>; questions: { field: string; source: string | null }[]; missing: string[] }
    // jsonb keeps no key order.
    expect(Object.keys(out.facts).sort()).toEqual(['area', 'district', 'wood'])
    expect(out.questions.map((q) => [q.field, q.source])).toEqual([
      ['city', "Beykoz'da"],
      ['year', null],
    ])
    expect(out.missing).toEqual([])

    // The public reads only published projects, and no public photo page changed: media.project is empty on every photo.
    const pub = await payload.find({ collection: 'projects', where: { id: { equals: draft.id } }, overrideAccess: false, depth: 0 })
    expect(pub.totalDocs).toBe(0)
    const photos = await payload.find({ collection: 'media', where: { id: { in: photoIds } }, depth: 0, pagination: false })
    expect(photos.docs.map((m) => m.project ?? null)).toEqual(photoIds.map(() => null))
    expect(photos.docs.find((m) => m.id === photoIds[2])?.status).toBe('pending')
  })

  it('refuses a start without a narration or without photos', async () => {
    const empty = await start(editor, { kind: 'draftProject', narration: ' ', mediaIds: [photoIds[0]] })
    expect(empty.status).toBe(400)
    expect(((await empty.json()) as { error: string }).error).toBe('İşi birkaç cümleyle anlatın.')
    const none = await start(editor, { kind: 'draftProject', narration: 'Deck yaptık.' })
    expect(none.status).toBe(400)
    expect(((await none.json()) as { error: string }).error).toBe('Projeye en az bir fotoğraf seçin.')
  })
})
