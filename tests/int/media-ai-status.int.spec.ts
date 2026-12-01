// #287: GET /api/media/ai-status?ids=… — the Fotoğraflar polling endpoint: staff only, the given photos plus whether a
// tagImage job is still queued for each. Success is read from the photo, never from the job (the row is deleted).
import { createLocalReq, getPayload, type Payload } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { mediaAiStatusEndpoint } from '@/endpoints/mediaAiStatus'

let payload: Payload
const created: { collection: 'media' | 'users'; id: number }[] = []

beforeAll(async () => {
  const { default: config } = await import('@/payload.config')
  payload = await getPayload({ config: await config })
})
afterAll(async () => {
  for (const c of created.reverse()) await payload.delete({ collection: c.collection, id: c.id }).catch(() => {})
})

type Body = { docs: { id: number; alt?: string | null; jobQueued: boolean }[] }
const get = async (user: unknown, ids: string) => {
  const req = Object.assign(await createLocalReq({ user: user as never }, payload), { method: 'GET', searchParams: new URLSearchParams({ ids }) })
  return mediaAiStatusEndpoint.handler(req as never)
}
const photo = async (data: Record<string, unknown> = {}) => {
  const m = await payload.create({ collection: 'media', data, context: { skipAi: true }, file: PNG })
  created.push({ collection: 'media', id: m.id })
  return m
}
// 1×1 PNG: the endpoint never reads the file.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const PNG = { name: 'ai-status.png', mimetype: 'image/png', size: png.length, data: png }

async function editorUser() {
  const email = `ai-status-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@local.test`
  const u = await payload.create({ collection: 'users', data: { email, password: `pw-${Date.now()}`, name: 'Status', role: 'editor' } })
  created.push({ collection: 'users', id: u.id })
  return { ...u, collection: 'users' }
}

describe('GET /api/media/ai-status (#287)', () => {
  it('is open to an editor; anonymous gets 403', async () => {
    const m = await photo()
    expect((await get(null, String(m.id))).status).toBe(403)
    const res = await get(await editorUser(), String(m.id))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
  })

  it('reports a queued tagImage job per photo, and only for tagImage (translateMedia shares the key)', async () => {
    const editor = await editorUser()
    const [queued, none, other] = [await photo(), await photo(), await photo()]
    await payload.jobs.queue({ task: 'tagImage', input: { mediaId: String(queued.id) } })
    await payload.jobs.queue({ task: 'translateMedia', input: { mediaId: String(other.id) } })
    const body = (await (await get(editor, `${queued.id},${none.id},${other.id}`)).json()) as Body
    const flags = Object.fromEntries(body.docs.map((d) => [d.id, d.jobQueued]))
    expect(flags).toEqual({ [queued.id]: true, [none.id]: false, [other.id]: false })
    await payload.delete({ collection: 'payload-jobs', where: { concurrencyKey: { in: [`media:${queued.id}`, `media:${other.id}`] } } })
  })

  it('a job that gave up (hasError) or completed is not queued; the photo fields come back for the card', async () => {
    const editor = await editorUser()
    const m = await photo({ alt: 'Teras deck' })
    const job = await payload.jobs.queue({ task: 'tagImage', input: { mediaId: String(m.id) } })
    await payload.update({ collection: 'payload-jobs', id: job.id, data: { hasError: true } })
    const body = (await (await get(editor, String(m.id))).json()) as Body
    expect(body.docs).toMatchObject([{ id: m.id, alt: 'Teras deck', jobQueued: false }])
    await payload.delete({ collection: 'payload-jobs', id: job.id })
  })

  it('ignores malformed ids and unknown photos', async () => {
    const editor = await editorUser()
    const m = await photo()
    const body = (await (await get(editor, `abc,-1,${m.id},987654321,../1`)).json()) as Body
    expect(body.docs.map((d) => d.id)).toEqual([m.id])
    expect(((await (await get(editor, '')).json()) as Body).docs).toEqual([])
  })
})
