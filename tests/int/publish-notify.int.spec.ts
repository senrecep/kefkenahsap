// #266 (decision 72): the owner gets an e-mail when a record first goes live or a new language of it goes live,
// not on draft saves or re-publishing what is already live; a failed e-mail never takes the publish back.
import { createLocalReq, getPayload, handleEndpoints, type Payload } from 'payload'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import { routing } from '@/i18n/routing'
import { publishDoc } from '@/lib/publish/publishDoc'
import config from '@/payload.config'

let payload: Payload
let send: MockInstance
const stamp = Date.now()
const ids: number[] = []
const env = { ...process.env }
const admin = { id: 900_021, role: 'admin', collection: 'users', email: 'admin@example.test', name: 'Yönetici Test' } as never
const editor = { id: 900_022, role: 'editor', collection: 'users', email: 'editor@example.test' } as never
const tr = routing.defaultLocale
const other = routing.locales.find((l) => l !== tr)!

beforeAll(async () => {
  payload = await getPayload({ config: await config })
  process.env.RESEND_API_KEY ||= 're_test'
  process.env.PUBLISH_NOTIFY_EMAIL = 'owner-publish@test.local'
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
  for (const id of ids) await payload.delete({ collection: 'guides', id }).catch(() => {})
})

const reqFor = (user: unknown, locale: string) => createLocalReq({ user: user as never, locale }, payload)
const draftGuide = async (title: string) => {
  const g = await payload.create({ collection: 'guides', locale: tr, draft: true, req: await reqFor(editor, tr), data: { title } })
  ids.push(g.id)
  return g
}
const mails = () => send.mock.calls.map((c) => c[0] as { to: string; subject: string; html: string })

describe('publish notification', () => {
  it('first publish sends one e-mail: what, who, which language, page and admin links', async () => {
    const g = await draftGuide(`Bildirim ilk ${stamp}`)
    expect(send).not.toHaveBeenCalled() // a draft create is not a publish

    expect((await publishDoc({ req: await reqFor(editor, tr), collection: 'guides', id: g.id })).ok).toBe(true)

    expect(mails()).toHaveLength(1)
    const [m] = mails()
    expect(m!.to).toBe('owner-publish@test.local')
    expect(m!.subject).toMatch(/^Yayınlandı: Yazı — /)
    expect(m!.subject).toContain(`Bildirim ilk ${stamp}`)
    expect(m!.subject).toContain('Türkçe')
    expect(m!.html).toContain('editor@example.test')
    expect(m!.html).toMatch(new RegExp(`href="[^"]*/tr/rehber/${g.slug}"`))
    expect(m!.html).toMatch(new RegExp(`href="[^"]*/admin/collections/guides/${g.id}"`))
  })

  it('publishing EN while TR is live sends one e-mail naming EN', async () => {
    const g = await draftGuide(`Bildirim dil ${stamp}`)
    await publishDoc({ req: await reqFor(editor, tr), collection: 'guides', id: g.id })
    await payload.update({ collection: 'guides', id: g.id, locale: other, draft: true, data: { title: `[${other}] Bildirim ${stamp}` } })
    send.mockClear()

    expect((await publishDoc({ req: await reqFor(admin, other), collection: 'guides', id: g.id })).ok).toBe(true)

    expect(mails()).toHaveLength(1)
    expect(mails()[0]!.subject).toContain('İngilizce')
    expect(mails()[0]!.subject).not.toContain('Türkçe')
    expect(mails()[0]!.html).toContain('Yönetici Test')
  })

  it('draft saves and re-publishing a live language send nothing', async () => {
    const g = await draftGuide(`Bildirim sessiz ${stamp}`)
    await payload.update({ collection: 'guides', id: g.id, locale: tr, draft: true, req: await reqFor(editor, tr), data: { excerpt: 'taslak' } })
    expect(send).not.toHaveBeenCalled()

    await publishDoc({ req: await reqFor(editor, tr), collection: 'guides', id: g.id })
    send.mockClear()

    await payload.update({ collection: 'guides', id: g.id, locale: tr, draft: true, req: await reqFor(editor, tr), data: { excerpt: 'yeni taslak' } })
    await payload.update({ collection: 'guides', id: g.id, locale: other, draft: true, req: await reqFor(admin, other), data: { title: `[${other}] taslak ${stamp}` } })
    expect((await publishDoc({ req: await reqFor(editor, tr), collection: 'guides', id: g.id, data: { excerpt: 'güncel' } })).ok).toBe(true)
    expect(send).not.toHaveBeenCalled()
  })

  it('a failing e-mail does not take the publish back', async () => {
    send.mockRejectedValue(new Error('resend down'))
    const g = await draftGuide(`Bildirim hata ${stamp}`)

    expect((await publishDoc({ req: await reqFor(editor, tr), collection: 'guides', id: g.id })).ok).toBe(true)

    expect(send).toHaveBeenCalledTimes(1)
    const live = await payload.find({ collection: 'guides', locale: tr, draft: false, overrideAccess: false, depth: 0, where: { id: { equals: g.id } } })
    expect(live.docs[0]?.title).toBe(`Bildirim hata ${stamp}`)
  })

  it('the publish does not wait for the e-mail (no Resend round trip inside the transaction)', async () => {
    let release!: () => void
    send.mockReturnValue(new Promise<void>((r) => (release = r)) as never)
    const g = await draftGuide(`Bildirim bekleme ${stamp}`)
    try {
      const outcome = await Promise.race([
        publishDoc({ req: await reqFor(editor, tr), collection: 'guides', id: g.id }).then((r) => r.ok),
        new Promise((r) => setTimeout(() => r('waited for the e-mail'), 3000)),
      ])
      expect(outcome).toBe(true)
      expect(send).toHaveBeenCalledTimes(1)
    } finally {
      release()
    }
  })

  it('without a Resend key nothing is sent and the publish goes through', async () => {
    const key = process.env.RESEND_API_KEY
    delete process.env.RESEND_API_KEY
    try {
      const g = await draftGuide(`Bildirim anahtarsız ${stamp}`)
      expect((await publishDoc({ req: await reqFor(editor, tr), collection: 'guides', id: g.id })).ok).toBe(true)
      expect(send).not.toHaveBeenCalled()
    } finally {
      process.env.RESEND_API_KEY = key
    }
  })

  it('falls back to LEADS_NOTIFY_EMAIL without PUBLISH_NOTIFY_EMAIL', async () => {
    const own = process.env.PUBLISH_NOTIFY_EMAIL
    const leads = process.env.LEADS_NOTIFY_EMAIL
    process.env.PUBLISH_NOTIFY_EMAIL = ''
    process.env.LEADS_NOTIFY_EMAIL = 'leads-owner@test.local'
    try {
      const g = await draftGuide(`Bildirim yedek ${stamp}`)
      await publishDoc({ req: await reqFor(editor, tr), collection: 'guides', id: g.id })
      expect(mails().map((m) => m.to)).toEqual(['leads-owner@test.local'])
    } finally {
      process.env.PUBLISH_NOTIFY_EMAIL = own
      if (leads === undefined) delete process.env.LEADS_NOTIFY_EMAIL
      else process.env.LEADS_NOTIFY_EMAIL = leads
    }
  })

  it('REST publish by a real editor (the admin "Yayınla: TR" path) sends one e-mail inside the transaction', async () => {
    // The first account always becomes admin (Users hook): make sure ours is not the first.
    const seat = (await payload.count({ collection: 'users' })).totalDocs
      ? undefined
      : await payload.create({ collection: 'users', data: { email: `pn-ad-${stamp}@example.test`, password: `P-${stamp}-a` } })
    const email = `pn-ed-${stamp}@example.test`
    const user = await payload.create({ collection: 'users', data: { email, password: `P-${stamp}-r`, role: 'editor' } })
    try {
      const g = await draftGuide(`Bildirim REST ${stamp}`)
      const { token } = await payload.login({ collection: 'users', data: { email, password: `P-${stamp}-r` } })
      const request = new Request(`http://localhost/api/guides/${g.id}?locale=${tr}&publishSpecificLocale=${tr}`, {
        method: 'PATCH',
        headers: { Authorization: `JWT ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ _status: 'published' }),
      })
      const res = await handleEndpoints({ config: await config, request })
      expect(res.status, await res.text()).toBe(200)
      expect(mails()).toHaveLength(1)
      expect(mails()[0]!.html).toContain(email)
    } finally {
      await payload.delete({ collection: 'users', id: user.id })
      if (seat) await payload.delete({ collection: 'users', id: seat.id })
    }
  })

  it('system writes without a user (seed, jobs) send nothing', async () => {
    const g = await payload.create({ collection: 'guides', locale: tr, data: { title: `Bildirim sistem ${stamp}`, _status: 'published' } })
    ids.push(g.id)
    expect(send).not.toHaveBeenCalled()
  })
})
