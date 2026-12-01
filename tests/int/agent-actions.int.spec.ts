// #305 (decision 79): an agent card tool only opens a pending `agent-actions` record; the work happens on "Evet" at
// POST /api/ai/agent/confirm (no LLM): same user, pending once, not expired, args unchanged, rules checked again.
import { createLocalReq, getPayload, handleEndpoints, type Payload } from 'payload'
import sharp from 'sharp'
import { SystemDateTimeProvider } from 'tsentials/time'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import { routing } from '@/i18n/routing'
import { openAgentAction } from '@/lib/agent/confirm'
import config from '@/payload.config'

import { expectPendingDraftStaysHidden } from './pending-draft'

let payload: Payload
let send: MockInstance
const stamp = Date.now()
const tr = routing.defaultLocale
const other = routing.locales.find((l) => l !== tr)!
const env = { ...process.env }
const mediaIds: number[] = []
const guideIds: number[] = []
const actionIds: number[] = []
const users: Record<'admin' | 'editor' | 'editor2', { id: number; token: string; doc: unknown }> = {} as never
let beforeMain: Record<string, unknown> | undefined
let beforeLatest: { version: Record<string, unknown>; createdAt: string } | undefined

const call = async (who: keyof typeof users | 'anon', method: string, url: string, body?: unknown, type = 'application/json') => {
  const res = await handleEndpoints({
    config,
    request: new Request(`http://localhost:3000/api${url}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      headers: { 'Content-Type': type, ...(who === 'anon' ? {} : { Authorization: `JWT ${users[who].token}` }) },
    }),
  })
  return { status: res.status, json: (await res.json()) as Record<string, unknown> }
}
const confirm = (who: keyof typeof users | 'anon', id: unknown) => call(who, 'POST', '/ai/agent/confirm', { id })

let n = 0
async function photo() {
  const k = `int-agent-${stamp}-${++n}`
  const data = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 90, g: 80, b: 60 } } }).webp().toBuffer()
  const doc = await payload.create({
    collection: 'media',
    locale: tr,
    data: { seoFilename: k, title: `Agent ${k}`, alt: `Ahşap deck ${k}`, status: 'approved' } as never,
    file: { data, mimetype: 'image/webp', name: `${k}.webp`, size: data.length },
    context: { skipAi: true },
  })
  mediaIds.push(doc.id)
  return doc.id
}
const trashedAt = async (id: number) => (await payload.findByID({ collection: 'media', id, depth: 0, trash: true })).deletedAt ?? null
const restore = (id: number) => payload.update({ collection: 'media', id, trash: true, data: { deletedAt: null } as never, context: { skipAi: true } })
const reqFor = (who: keyof typeof users, locale: string = tr) => createLocalReq({ user: users[who].doc as never, locale }, payload)
const action = (id: number) => payload.findByID({ collection: 'agent-actions', id, depth: 0 })

async function open(who: keyof typeof users, tool: string, args: unknown) {
  const r = await openAgentAction({ req: await reqFor(who), tool, args, conversationId: `conv-${stamp}`, clock: SystemDateTimeProvider })
  if (!r.ok) throw new Error(`open failed: ${r.errors[0]!.code} ${r.errors[0]!.description}`)
  actionIds.push(r.value.id)
  return r.value
}

const EMPTY_HERO = { mobileImage: null, slides: [] }
async function publishHome(image: number) {
  await payload.updateGlobal({ slug: 'homepage', locale: tr, data: { _status: 'published', layout: [{ blockType: 'hero', heading: `Hero ${stamp}`, image, ...EMPTY_HERO }] } as never })
  const home = await payload.findGlobal({ slug: 'homepage', locale: tr, draft: false, depth: 0 })
  const layout = (home.layout ?? []).map((b) => (b.blockType === 'hero' ? { ...b, heading: `[${other}] Hero ${stamp}` } : b))
  await payload.updateGlobal({ slug: 'homepage', locale: other, data: { _status: 'published', layout } as never })
}

beforeAll(async () => {
  payload = await getPayload({ config: await config })
  process.env.RESEND_API_KEY ||= 're_test'
  process.env.PUBLISH_NOTIFY_EMAIL = 'owner-agent@test.local'
  beforeMain = (await payload.findGlobal({ slug: 'homepage', draft: false, depth: 0, locale: 'all' })) as never
  beforeLatest = (await payload.findGlobalVersions({ slug: 'homepage', where: { latest: { equals: true } }, limit: 1, depth: 0, locale: 'all' })).docs[0] as never
  // Admin first: the first account always becomes admin (Users hook).
  for (const who of ['admin', 'editor', 'editor2'] as const) {
    const email = `agent-${who}-${stamp}@example.test`
    const password = `P-${stamp}-${who}`
    const doc = await payload.create({ collection: 'users', data: { email, password, role: who === 'admin' ? 'admin' : 'editor' } as never })
    users[who] = { id: doc.id, doc: { ...doc, collection: 'users' }, token: (await payload.login({ collection: 'users', data: { email, password } })).token! }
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
  if (beforeMain) await payload.db.updateGlobal({ slug: 'homepage', data: beforeMain })
  if (beforeLatest) await payload.db.createGlobalVersion({ globalSlug: 'homepage', versionData: beforeLatest.version as never, autosave: false, createdAt: beforeLatest.createdAt, updatedAt: new Date().toISOString() })
  for (const id of actionIds) await payload.delete({ collection: 'agent-actions', id }).catch(() => {})
  for (const id of guideIds) await payload.delete({ collection: 'guides', id }).catch(() => {})
  for (const id of mediaIds) await payload.delete({ collection: 'media', id, trash: true }).catch(() => {})
  for (const u of Object.values(users)) await payload.delete({ collection: 'users', id: u.id }).catch(() => {})
})

describe('openAgentAction', () => {
  it('writes a pending card with the server-read target list, a 10-minute expiry and nothing changed yet', async () => {
    const m = await photo()
    const before = Date.now()
    const opened = await open('editor', 'trashDocs', { collection: 'media', ids: [m] })
    // #309: a photo going to the trash also lists where it is shown (here: nowhere); #310: with its CDN thumbnail.
    const thumb = (await payload.findByID({ collection: 'media', id: m, depth: 0 })).thumbnailURL
    expect(opened.preview).toEqual([{ collection: 'media', id: m, title: `Agent int-agent-${stamp}-${n}`, thumb, uses: [] }])
    const row = await action(opened.id)
    expect(row.status).toBe('pending')
    expect(row.tool).toBe('trashDocs')
    expect(row.conversationId).toBe(`conv-${stamp}`)
    expect(typeof row.user === 'object' ? row.user?.id : row.user).toBe(users.editor.id)
    const ttl = new Date(row.expiresAt).getTime() - before
    expect(ttl).toBeGreaterThan(9 * 60_000)
    expect(ttl).toBeLessThanOrEqual(10 * 60_000 + 5_000)
    expect(await trashedAt(m)).toBeNull()
  })

  it('refuses 51 targets and a target the user cannot find', async () => {
    const ids = Array.from({ length: 51 }, (_, i) => i + 1)
    const many = await openAgentAction({ req: await reqFor('editor'), tool: 'trashDocs', args: { collection: 'media', ids }, clock: SystemDateTimeProvider })
    expect(!many.ok && many.errors[0]?.code).toBe('Agent.TooManyTargets')
    const missing = await openAgentAction({ req: await reqFor('editor'), tool: 'trashDocs', args: { collection: 'media', ids: [987654321] }, clock: SystemDateTimeProvider })
    expect(!missing.ok && missing.errors[0]?.code).toBe('Agent.TargetNotFound')
  })
})

describe('POST /api/ai/agent/confirm', () => {
  it("another user's confirm is 403 and leaves the card pending; the owner's then runs it", async () => {
    const m = await photo()
    const { id } = await open('editor', 'trashDocs', { collection: 'media', ids: [m] })
    for (const who of ['editor2', 'admin'] as const) {
      const r = await confirm(who, id)
      expect(r.status).toBe(403)
      expect(r.json.code).toBe('Agent.NotYours')
    }
    expect((await action(id)).status).toBe('pending')
    expect(await trashedAt(m)).toBeNull()

    const ok = await confirm('editor', id)
    expect(ok.status, JSON.stringify(ok.json)).toBe(200)
    expect(ok.json.status).toBe('executed')
    expect(await trashedAt(m)).toBeTruthy()
    expect((await action(id)).status).toBe('executed')
  })

  it('an expired card is refused, marked expired, and nothing runs', async () => {
    const m = await photo()
    const { id } = await open('editor', 'trashDocs', { collection: 'media', ids: [m] })
    await payload.update({ collection: 'agent-actions', id, data: { expiresAt: new Date(Date.now() - 1000).toISOString() } })
    const r = await confirm('editor', id)
    expect(r.status).toBe(409)
    expect(r.json.code).toBe('Agent.Expired')
    expect((await action(id)).status).toBe('expired')
    expect(await trashedAt(m)).toBeNull()
  })

  it('a second confirm has no effect, also when two arrive at once', async () => {
    const m = await photo()
    const { id } = await open('editor', 'trashDocs', { collection: 'media', ids: [m] })
    expect((await confirm('editor', id)).status).toBe(200)
    await restore(m)
    const again = await confirm('editor', id)
    expect(again.status).toBe(409)
    expect(again.json.code).toBe('Agent.NotPending')
    expect(await trashedAt(m)).toBeNull()

    const m2 = await photo()
    const race = await open('editor', 'trashDocs', { collection: 'media', ids: [m2] })
    const statuses = (await Promise.all([confirm('editor', race.id), confirm('editor', race.id)])).map((r) => r.status).sort()
    expect(statuses).toEqual([200, 409])
    expect(await trashedAt(m2)).toBeTruthy()
  })

  it('a multi-target card runs every target on its own: one failure marks it failed, the others still go', async () => {
    const [a, b] = [await photo(), await photo()]
    const { id } = await open('editor', 'trashDocs', { collection: 'media', ids: [b, a] })
    await payload.update({ collection: 'media', id: b, data: { deletedAt: new Date().toISOString() } as never, context: { skipAi: true } })
    const r = await confirm('editor', id)
    expect(r.status).toBe(200)
    expect(r.json.status).toBe('failed')
    expect(r.json.targets).toEqual([
      { id: b, ok: false, error: 'Kayıt bulunamadı; silinmiş ya da çöpte olabilir.' },
      { id: a, ok: true },
    ])
    expect(await trashedAt(a)).toBeTruthy()
    expect((await action(id)).status).toBe('failed')
  })

  it('a restore card brings a trashed photo back (media, decision 96)', async () => {
    const m = await photo()
    expect((await confirm('editor', (await open('editor', 'trashDocs', { collection: 'media', ids: [m] })).id)).status).toBe(200)
    const { id, preview } = await open('editor', 'restoreFromTrash', { collection: 'media', ids: [m] })
    expect(preview.map((t) => t.id)).toEqual([m])
    expect((await confirm('editor', id)).status).toBe(200)
    expect(await trashedAt(m)).toBeNull()
  })

  it('the homepage hero photo is refused at confirm too, even when it became the hero after the card opened', async () => {
    const m = await photo()
    const { id } = await open('editor', 'trashDocs', { collection: 'media', ids: [m] })
    await publishHome(m)
    const r = await confirm('editor', id)
    expect(r.status).toBe(409)
    expect(r.json.code).toBe('Agent.HeroPhoto')
    expect(r.json.error).toContain('Önce yeni ana sayfa fotoğrafı seçin')
    expect((await action(id)).status).toBe('rejected')
    expect(await trashedAt(m)).toBeNull()
  })

  it('a failed homepage read at confirm leaves the card pending, so the retry the message invites works', async () => {
    const m = await photo()
    const { id } = await open('editor', 'trashDocs', { collection: 'media', ids: [m] })
    const real = payload.findGlobal.bind(payload)
    const spy = vi.spyOn(payload, 'findGlobal').mockImplementation(((args: { slug: string }) =>
      args.slug === 'homepage' ? Promise.reject(new Error('db down')) : real(args as never)) as never)
    const r = await confirm('editor', id).finally(() => spy.mockRestore())
    expect(r.status).toBe(500)
    expect((await action(id)).status).toBe('pending')
    expect(await trashedAt(m)).toBeNull()
    expect((await confirm('editor', id)).status).toBe(200)
    expect(await trashedAt(m)).not.toBeNull()
  })

  it('a card whose args changed after it was shown is refused and nothing runs', async () => {
    const [m, other] = [await photo(), await photo()]
    const { id } = await open('editor', 'trashDocs', { collection: 'media', ids: [m] })
    await payload.update({ collection: 'agent-actions', id, data: { args: { collection: 'media', ids: [other] } } })
    const r = await confirm('editor', id)
    expect(r.status).toBe(409)
    expect(r.json.code).toBe('Agent.ArgsChanged')
    expect((await action(id)).status).toBe('rejected')
    expect(await trashedAt(m)).toBeNull()
    expect(await trashedAt(other)).toBeNull()
  })

  it('a confirmed publish takes only the card language live (the EN AI draft stays off) and mails the owner', async () => {
    const g = await payload.create({ collection: 'guides', locale: tr, draft: true, req: await reqFor('editor'), data: { title: `Agent yayın ${stamp}` } })
    guideIds.push(g.id)
    await payload.update({ collection: 'guides', id: g.id, locale: other, draft: true, data: { title: `[${other}] AI ${stamp}` } })
    const { id } = await open('editor', 'publish', { collection: 'guides', ids: [g.id], locale: tr })
    expect(send).not.toHaveBeenCalled()

    const r = await confirm('editor', id)
    expect(r.status, JSON.stringify(r.json)).toBe(200)

    const pub = (locale: string) =>
      payload.find({ collection: 'guides', locale: locale as 'tr', fallbackLocale: false, draft: false, overrideAccess: false, depth: 0, where: { id: { equals: g.id } } })
    expect((await pub(tr)).docs[0]?.title).toBe(`Agent yayın ${stamp}`)
    expect((await pub(other)).docs[0]?.title ?? null).toBeNull()
    expect(send).toHaveBeenCalledTimes(1)
    expect((send.mock.calls[0]![0] as { to: string }).to).toBe('owner-agent@test.local')
  })

  it('a confirmed publish of a live TR guide leaves its pending EN draft hidden', async () => {
    await expectPendingDraftStaysHidden(
      payload,
      async (gid) => {
        const { id } = await open('editor', 'publish', { collection: 'guides', ids: [gid], locale: tr })
        expect((await confirm('editor', id)).status).toBe(200)
      },
      guideIds,
    )
  })

  it('refuses anonymous, non-JSON, a bad id and an unknown card', async () => {
    expect((await confirm('anon', 1)).status).toBe(401)
    expect((await call('editor', 'POST', '/ai/agent/confirm', { id: 1 }, 'text/plain')).status).toBe(415)
    expect((await confirm('editor', 'x')).status).toBe(400)
    expect((await confirm('editor', 987654321)).status).toBe(404)
  })
})

describe('agent-actions access', () => {
  it('only the admin reads the audit log; nobody writes it over the API', async () => {
    const m = await photo()
    const { id } = await open('editor', 'trashDocs', { collection: 'media', ids: [m] })
    expect((await call('editor', 'GET', `/agent-actions/${id}`)).status).toBe(403)
    expect((await call('admin', 'GET', `/agent-actions/${id}`)).status).toBe(200)
    expect((await call('admin', 'PATCH', `/agent-actions/${id}`, { status: 'executed' })).status).toBe(403)
    expect((await call('admin', 'POST', '/agent-actions', { tool: 'trashDocs' })).status).toBe(403)
    expect((await action(id)).status).toBe('pending')
  })
})
