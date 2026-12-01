// #296: wizard runs in the background against the fake model (AI_FAKE_PROVIDER=1). The job makes a guide draft that the
// public never reads; a budget that cannot cover the run fails it before any model call; a run is its owner's.
import { createLocalReq, getPayload, type Payload } from 'payload'
import sharp from 'sharp'
import { createFakeDateTimeProvider } from 'tsentials/time'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { fakeCalls } from '@/ai/fake'
import { runErrorMessage, WIZARD_QUEUE } from '@/ai/wizard/runs'
import { startGuideRun } from '@/ai/wizard/runGuide'
import { aiRunStartEndpoint, aiRunStatusEndpoint } from '@/endpoints/aiRuns'
import { releaseStuckRuns, STUCK_AFTER_MS } from '@/jobs/releaseStuck'

const stamp = Date.now()
let payload: Payload
type U = { id: number; collection: 'users'; role: 'admin' | 'editor'; email: string }
let editor: U
let other: U
let admin: U
let photoId: number
let categoryId: number
const guideIds: number[] = []
const runIds: number[] = []

const user = async (role: U['role'], tag: string): Promise<U> => {
  const u = await payload.create({ collection: 'users', data: { email: `ai-runs-${tag}-${stamp}@test.local`, password: 'x-strong-pass', name: tag, role } })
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
  // Admin first: on an empty DB the first account becomes an admin whatever its role says.
  admin = await user('admin', 'admin')
  editor = await user('editor', 'editor')
  other = await user('editor', 'other')
  const buf = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 90, g: 80, b: 60 } } }).webp().toBuffer()
  const photo = await payload.create({
    collection: 'media',
    locale: 'tr',
    data: { seoFilename: `ai-runs-${stamp}`, title: 'Bahçe deck', alt: 'Bahçede iroko deck', caption: 'İroko deck', status: 'approved' } as never,
    file: { data: buf, mimetype: 'image/webp', name: `ai-runs-${stamp}.webp`, size: buf.length },
    context: { skipAi: true },
  })
  photoId = photo.id
  categoryId = (await payload.find({ collection: 'categories', sort: '_order', limit: 1, depth: 0 })).docs[0]?.id
    ?? (await payload.create({ collection: 'categories', locale: 'tr', data: { name: `Deck ${stamp}`, slug: `deck-${stamp}` } as never })).id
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

describe('wizard guide run (#296)', () => {
  it('queues, then the job writes a guide draft the public cannot read and marks the run ready', async () => {
    const res = await start(editor, { kind: 'wizardGuide', topic: `Deck bakımı ${stamp}`, notes: 'Yılda bir yağlanır\nÖnce yıkanır', mediaIds: [photoId], _status: 'published' })
    expect(res.status).toBe(202)
    const { id } = (await res.json()) as { id: number }
    runIds.push(id)
    expect(await (await status(editor, id)).json()).toMatchObject({ id, status: 'queued', result: null, error: null })

    await runQueue()
    const body = (await (await status(editor, id)).json()) as { status: string; result: { collection: string; id: number } }
    expect(body.status).toBe('ready')
    expect(body.result.collection).toBe('guides')
    guideIds.push(body.result.id)

    const draft = await payload.findByID({ collection: 'guides', id: body.result.id, locale: 'tr', draft: true, depth: 0 })
    expect(draft._status).toBe('draft')
    expect(draft.title).toBe(`Deck bakımı ${stamp}`)
    expect(draft.slug).toBe(`deck-bakimi-${stamp}`)
    expect(draft.excerpt).toBe(`Taslak: Deck bakımı ${stamp}`)
    // The offered, approved photo is placed and is the cover; the id the server never offered (999999) is gone.
    expect(JSON.stringify(draft.body)).toContain(`"value":${photoId}`)
    expect(JSON.stringify(draft.body)).not.toContain('999999')
    expect(draft.cover).toBe(photoId)
    expect(draft.relatedCategories).toEqual([categoryId])
    expect(draft.faq?.[0]?.a).toBe('Yılda bir yağlanır')

    // The public reads only published guides: neither the list nor the document shows the draft.
    const pub = await payload.find({ collection: 'guides', where: { id: { equals: draft.id } }, overrideAccess: false, depth: 0 })
    expect(pub.totalDocs).toBe(0)

    const run = await payload.findByID({ collection: 'ai-runs', id, depth: 0 })
    expect(run.costUsd).toBeGreaterThan(0)
    const usage = await payload.find({ collection: 'ai-usage', where: { docRef: { equals: `ai-runs:${id}` } }, depth: 0 })
    expect(usage.docs.map((u) => [u.source, u.state, u.ok])).toEqual([['wizard', 'settled', true]])
  })

  it('a taken slug gets -2 instead of failing the paid run', async () => {
    const res = await start(editor, { kind: 'wizardGuide', topic: `Deck bakımı ${stamp}` })
    const { id } = (await res.json()) as { id: number }
    runIds.push(id)
    await runQueue()
    const run = await payload.findByID({ collection: 'ai-runs', id, depth: 0 })
    expect(run.status).toBe('ready')
    const guideId = Number(run.resultRef!.split(':')[1])
    guideIds.push(guideId)
    expect((await payload.findByID({ collection: 'guides', id: guideId, locale: 'tr', draft: true, depth: 0 })).slug).toBe(`deck-bakimi-${stamp}-2`)
  })

  it('a budget that cannot cover the run fails it in Turkish without calling the model', async () => {
    await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 1000 } })
    const res = await start(editor, { kind: 'wizardGuide', topic: `Pergola ${stamp}` })
    const { id } = (await res.json()) as { id: number }
    runIds.push(id)
    // Shrunk after the start (its gate only refuses a budget already used up); the reservation is the binding check.
    await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 0.000001 } })
    const calls = fakeCalls.filter((c) => c.task === 'wizardGuide').length
    try {
      await runQueue()
    } finally {
      await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 1000 } })
    }
    expect(fakeCalls.filter((c) => c.task === 'wizardGuide').length).toBe(calls)
    const body = (await (await status(editor, id)).json()) as { status: string; error: string; result: unknown }
    expect(body).toMatchObject({ status: 'failed', result: null })
    expect(['AI.BudgetExceeded', 'AI.BudgetInsufficient'].map(runErrorMessage)).toContain(body.error)
    expect(body.error).toMatch(/yapay zekâ bütçe/)
  })

  it("another editor's run is 403, the admin reads it, signed out is 401, unknown 404", async () => {
    const id = runIds[0]!
    expect((await status(other, id)).status).toBe(403)
    expect((await status(admin, id)).status).toBe(200)
    expect((await status(null, id)).status).toBe(401)
    expect((await status(editor, 987654321)).status).toBe(404)
    // The collection itself: an editor lists only their own runs and cannot write any.
    const mine = await payload.find({ collection: 'ai-runs', where: { id: { in: runIds } }, overrideAccess: false, user: other as never, depth: 0 })
    expect(mine.totalDocs).toBe(0)
    await expect(payload.update({ collection: 'ai-runs', id, data: { status: 'queued' }, overrideAccess: false, user: editor as never })).rejects.toThrow()
  })

  it("counts queued runs at the start, and a press after it does not fail the accepted run (#269)", async () => {
    const busy = await user('editor', 'busy')
    const press = (n: number) =>
      Promise.all(Array.from({ length: n }, () => payload.create({ collection: 'ai-usage', depth: 0, data: { task: 'translate', costUsd: 0, state: 'settled', source: 'button', user: busy.id } as never })))
    try {
      await press(8)
      const accepted: number[] = []
      for (const topic of ['Bir', 'İki']) {
        const res = await start(busy, { kind: 'wizardGuide', topic: `${topic} ${stamp}` })
        expect(res.status).toBe(202)
        accepted.push(((await res.json()) as { id: number }).id)
      }
      runIds.push(...accepted)
      // 8 rows + 2 queued runs = the limit of 10: a third start is refused now, not failed later inside its job.
      expect((await start(busy, { kind: 'wizardGuide', topic: `Üç ${stamp}` })).status).toBe(429)
      // A press after the starts takes the user to 9 rows; the runs already shown as preparing still finish.
      await press(1)
      await runQueue()
      const runs = await payload.find({ collection: 'ai-runs', where: { id: { in: accepted } }, depth: 0 })
      expect(runs.docs.map((r) => r.status)).toEqual(['ready', 'ready'])
      guideIds.push(...runs.docs.map((r) => Number(r.resultRef!.split(':')[1])))
    } finally {
      await payload.delete({ collection: 'ai-usage', where: { user: { equals: busy.id } } })
      await payload.delete({ collection: 'users', id: busy.id })
    }
  })

  it('refuses a start without a topic', async () => {
    const res = await start(editor, { kind: 'wizardGuide', topic: '  ' })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error).toBe('Yazının konusunu birkaç kelimeyle yazın.')
  })

  it('a run left running by a dead process ends failed, and its job then pays nothing', async () => {
    const run = await payload.create({ collection: 'ai-runs', depth: 0, data: { kind: 'wizardGuide', status: 'running', input: { topic: 'Takılı', notes: [], mediaIds: [] }, user: editor.id } })
    runIds.push(run.id)
    await payload.jobs.queue({ task: 'wizardGuide', queue: WIZARD_QUEUE, input: { runId: String(run.id) } })
    expect(await releaseStuckRuns(payload, createFakeDateTimeProvider(new Date()))).toBe(0)
    const later = createFakeDateTimeProvider(new Date(Date.now() + STUCK_AFTER_MS + 60_000))
    expect(await releaseStuckRuns(payload, later)).toBeGreaterThanOrEqual(1)
    const calls = fakeCalls.filter((c) => c.task === 'wizardGuide').length
    await runQueue()
    expect(fakeCalls.filter((c) => c.task === 'wizardGuide').length).toBe(calls)
    const after = await payload.findByID({ collection: 'ai-runs', id: run.id, depth: 0 })
    expect([after.status, after.error]).toEqual(['failed', runErrorMessage('Run.Stuck')])
  })

  it('a run whose job could not be queued ends failed, not queued forever', async () => {
    const spy = vi.spyOn(payload.jobs, 'queue').mockRejectedValueOnce(new Error('db down'))
    const before = await payload.find({ collection: 'ai-runs', where: { user: { equals: editor.id } }, depth: 0, pagination: false, select: { status: true } })
    const r = await startGuideRun(payload, { userId: editor.id, input: { topic: 'Kuyruk', notes: [], mediaIds: [] } })
    spy.mockRestore()
    expect(r.ok ? 'ok' : r.errors[0]!.code).toBe('AI.QueueFailed')
    const known = new Set(before.docs.map((d) => d.id))
    const rows = (await payload.find({ collection: 'ai-runs', where: { user: { equals: editor.id } }, depth: 0, pagination: false })).docs.filter((d) => !known.has(d.id))
    runIds.push(...rows.map((d) => d.id))
    expect(rows.map((d) => [d.status, d.error])).toEqual([['failed', runErrorMessage('AI.QueueFailed')]])
  })

  it('a run still queued after the stuck window (its job never started) ends failed too', async () => {
    const run = await payload.create({ collection: 'ai-runs', depth: 0, data: { kind: 'wizardGuide', status: 'queued', input: { topic: 'Bekleyen', notes: [], mediaIds: [] }, user: editor.id } })
    runIds.push(run.id)
    expect(await releaseStuckRuns(payload, createFakeDateTimeProvider(new Date()))).toBe(0)
    const later = createFakeDateTimeProvider(new Date(Date.now() + STUCK_AFTER_MS + 60_000))
    expect(await releaseStuckRuns(payload, later)).toBeGreaterThanOrEqual(1)
    const after = await payload.findByID({ collection: 'ai-runs', id: run.id, depth: 0 })
    expect([after.status, after.error]).toEqual(['failed', runErrorMessage('Run.Stuck')])
  })
})
