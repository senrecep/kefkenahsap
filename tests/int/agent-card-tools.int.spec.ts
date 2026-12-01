// #309 (decisions 76, 79, 89): the agent's card tools. Each one only opens a pending `agent-actions` card; the work runs
// on "Evet" (POST /api/ai/agent/confirm, no LLM). Pins: no card tool changes data (driven through POST /api/ai/agent with
// the fake provider), a restore gives back the pre-trash state, publish takes only the card's language live, 51 targets
// are refused, and each tool does its work on "Evet".
import { sql } from '@payloadcms/db-postgres'
import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { createLocalReq, getPayload, handleEndpoints, type Payload, type PayloadRequest } from 'payload'
import sharp from 'sharp'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import { RESULT_CLOSE, RESULT_OPEN } from '@/ai/agent/result'
import { agentTools } from '@/ai/agent/tools'
import { fakeAgent } from '@/ai/fake'
import { routing } from '@/i18n/routing'
import { moveToTrash } from '@/lib/trash/move'
import config from '@/payload.config'

import { expectPendingDraftStaysHidden } from './pending-draft'

vi.mock('next/cache', async (orig) => ({ ...(await orig<typeof import('next/cache')>()), unstable_cache: (fn: () => unknown) => fn }))

let payload: Payload
let send: MockInstance
const stamp = Date.now()
const key = `cardkey${stamp}`
const tr = routing.defaultLocale
const other = routing.locales.find((l) => l !== tr)!
const env = { ...process.env }
const created: { collection: 'media' | 'guides' | 'categories' | 'tags' | 'users'; id: number }[] = []
const guideIds: number[] = []
let editor: { id: number; token: string; doc: unknown }
let editorReq: PayloadRequest
const db = () => (payload.db as unknown as PostgresAdapter).drizzle

const api = async (method: string, url: string, body: unknown) => {
  const res = await handleEndpoints({
    config,
    request: new Request(`http://localhost:3000/api${url}`, {
      method,
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Authorization: `JWT ${editor.token}` },
    }),
  })
  return res
}
const confirm = async (id: number) => {
  const res = await api('POST', '/ai/agent/confirm', { id })
  return { status: res.status, json: (await res.json()) as { status?: string; targets?: { id: number; ok: boolean; error?: string }[] } }
}

let n = 0
async function photo(status: 'approved' | 'pending' = 'approved') {
  const k = `${key}-${++n}`
  const data = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 90, g: 80, b: 60 } } }).webp().toBuffer()
  const doc = await payload.create({
    collection: 'media',
    locale: tr,
    data: { seoFilename: k, title: `Kart ${k}`, alt: `Ahşap deck ${k}`, status } as never,
    file: { data, mimetype: 'image/webp', name: `${k}.webp`, size: data.length },
    context: { skipAi: true },
  })
  created.push({ collection: 'media', id: doc.id })
  return doc.id
}
async function guide(status: 'published' | 'draft') {
  const g = await payload.create({ collection: 'guides', locale: tr, data: { title: `Kart yazı ${key} ${++n}`, _status: status }, context: { skipAi: true } })
  created.push({ collection: 'guides', id: g.id })
  return g.id
}
const trashGuide = async (id: number) => {
  const r = await moveToTrash({ req: await createLocalReq({}, payload), collection: 'guides', id })
  if (!r.ok) throw new Error(JSON.stringify(r.errors))
}

/** A card tool's answer as the model gets it: JSON between the delimiters. */
async function tool(name: string, input: object) {
  const t = (agentTools(editorReq, { conversationId: `card-${stamp}` }) as Record<string, unknown>)[name] as { execute: (i: object, o: object) => Promise<string> }
  const out = await t.execute(input, { toolCallId: 't', messages: [] })
  expect(out.startsWith(`${RESULT_OPEN}\n`) && out.endsWith(`\n${RESULT_CLOSE}`)).toBe(true)
  return JSON.parse(out.slice(RESULT_OPEN.length + 1, -(RESULT_CLOSE.length + 1))) as { kart?: { id: number; hedefler: { id: number; uses?: unknown[]; goesLive?: boolean; thumb?: string }[]; ayrintilar: Record<string, unknown> }; hata?: string }
}
/** Opens a card through the tool and says "Evet" to it. */
async function yes(name: string, input: object) {
  const r = await tool(name, input)
  expect(r.hata, JSON.stringify(r)).toBeUndefined()
  const c = await confirm(r.kart!.id)
  expect(c.status, JSON.stringify(c.json)).toBe(200)
  return c.json
}

/** Row count and newest updated_at of every content table (as in ai-agent.int.spec.ts). agent_actions is not one. */
async function snapshot() {
  const tables = await db().execute(sql`
    SELECT DISTINCT table_name FROM information_schema.columns
    WHERE table_schema = 'public' AND column_name = 'updated_at'
      AND table_name ~ '^_?(media|categories|tags|projects|guides|pages|references|homepage|site_settings)(_|$)' ORDER BY table_name`)
  const out: Record<string, string> = {}
  for (const { table_name } of tables.rows as { table_name: string }[]) {
    const r = await db().execute(sql.raw(`SELECT count(*)::text AS n, max("updated_at")::text AS t FROM "${table_name}"`))
    const row = r.rows[0] as { n: string; t: string | null }
    out[table_name] = `${row.n}@${row.t}`
  }
  return out
}

const media = (id: number) => payload.findByID({ collection: 'media', id, locale: tr, depth: 0, trash: true })
const publicGuide = async (id: number, locale: string = tr) =>
  (await payload.find({ collection: 'guides', locale: locale as 'tr', fallbackLocale: false, overrideAccess: false, depth: 0, where: { id: { equals: id } } })).docs[0]

beforeAll(async () => {
  payload = await getPayload({ config: await config })
  process.env.RESEND_API_KEY ||= 're_test'
  process.env.PUBLISH_NOTIFY_EMAIL = 'owner-cards@test.local'
  await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 1000, agentMonthlyCapUsd: 1000 } })
  const email = `card-editor-${stamp}@example.test`
  const password = `P-${stamp}-editor`
  // On an empty users table the first account becomes admin (firstUserIsAdmin): make that one first, so the editor stays one.
  const owner = await payload.create({ collection: 'users', data: { email: `card-owner-${stamp}@example.test`, password, role: 'admin' } as never })
  created.push({ collection: 'users', id: owner.id })
  const u = await payload.create({ collection: 'users', data: { email, password, role: 'editor' } as never })
  created.push({ collection: 'users', id: u.id })
  editor = { id: u.id, doc: { ...u, collection: 'users' }, token: (await payload.login({ collection: 'users', data: { email, password } })).token! }
  editorReq = await createLocalReq({ user: editor.doc as never, locale: tr }, payload)
})
beforeEach(() => {
  send?.mockRestore()
  send = vi.spyOn(payload, 'sendEmail').mockResolvedValue(undefined as never)
})
afterEach(() => {
  fakeAgent.respond = undefined
})
afterAll(async () => {
  send?.mockRestore()
  for (const k of ['RESEND_API_KEY', 'PUBLISH_NOTIFY_EMAIL'] as const) {
    if (env[k] === undefined) delete process.env[k]
    else process.env[k] = env[k]
  }
  await db().execute(sql`DELETE FROM "agent_actions" WHERE "user_id" = ${editor.id}`)
  await db().execute(sql`DELETE FROM "ai_usage" WHERE "conversation_id" LIKE ${`card-${stamp}%`}`)
  const tags = await payload.find({ collection: 'tags', where: { name: { like: key } }, locale: tr, depth: 0, trash: true, pagination: false })
  for (const t of tags.docs) await payload.delete({ collection: 'tags', id: t.id, trash: true }).catch(() => {})
  for (const id of guideIds) await payload.delete({ collection: 'guides', id, trash: true }).catch(() => {})
  for (const { collection, id } of created.reverse()) await payload.delete({ collection, id, trash: true } as never).catch(() => {})
  await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 10, agentMonthlyCapUsd: 10 } })
})

describe('card tools change nothing; they only open a pending card (fake provider)', () => {
  it('all nine tools in one agent step: no content table changes, nine pending cards on this conversation', async () => {
    const [p, pending] = [await photo(), await photo('pending')]
    const [draft, live, trashed] = [await guide('draft'), await guide('published'), await guide('published')]
    await trashGuide(trashed)
    const category = (await payload.create({ collection: 'categories', locale: tr, draft: true, data: { name: `Kart kategori ${key}` } as never })).id
    created.push({ collection: 'categories', id: category })
    const tag = (await payload.create({ collection: 'tags', locale: tr, data: { name: `Kart etiket ${key}`, axis: 'setting' } })).id
    const calls = [
      { toolName: 'trashDocs', input: { collection: 'media', ids: [p] } },
      { toolName: 'restoreFromTrash', input: { collection: 'guides', ids: [trashed] } },
      { toolName: 'publish', input: { collection: 'guides', ids: [draft], locale: tr } },
      { toolName: 'unpublish', input: { collection: 'guides', ids: [live] } },
      { toolName: 'approveMedia', input: { ids: [pending] } },
      { toolName: 'setCategory', input: { ids: [p], category } },
      { toolName: 'addTags', input: { ids: [p], tags: [tag] } },
      { toolName: 'updateMediaFields', input: { ids: [p], data: { alt: `Yeni alt ${key}` } } },
      { toolName: 'createTag', input: { name: `Yeni etiket ${key}`, axis: 'setting' } },
    ]
    const before = await snapshot()
    fakeAgent.calls = 0
    fakeAgent.respond = (i) => (i === 0 ? calls : [])
    const conversationId = `card-${stamp}-all`
    const res = await api('POST', '/ai/agent', { id: conversationId, messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'Hepsini yap' }] }] })
    expect(res.status).toBe(200)
    const stream = await res.text()
    expect(stream).not.toContain('"type":"error"')
    // Step 2 got all nine answers, none of them an error.
    const sent = JSON.stringify(fakeAgent.prompts.at(-1))
    expect(sent).not.toContain('hata')
    expect(await snapshot()).toEqual(before)

    const rows = await payload.find({ collection: 'agent-actions', where: { conversationId: { equals: conversationId } }, depth: 0, pagination: false })
    expect(rows.docs.map((r) => r.tool).sort()).toEqual(calls.map((c) => c.toolName).sort())
    expect(rows.docs.every((r) => r.status === 'pending' && typeof r.usage === 'number')).toBe(true)
    expect((await media(p)).deletedAt ?? null).toBeNull()
    expect((await media(pending)).status).toBe('pending')
  })
})

describe('the card the model and the chat get', () => {
  it('a photo going to the trash lists where it is shown; a restore says what goes live again; names are read by the server', async () => {
    const p = await photo()
    const category = (await payload.create({ collection: 'categories', locale: tr, draft: true, data: { name: `Kapak ${key}`, cover: p } as never })).id
    created.push({ collection: 'categories', id: category })
    const trashCard = await tool('trashDocs', { collection: 'media', ids: [p] })
    expect(trashCard.kart!.hedefler[0]!.uses).toContainEqual({ collection: 'categories', id: category, title: `Kapak ${key}`, field: 'cover' })
    // #310: the chat card shows each photo's thumbnail: the CDN file, never /api/media/file.
    const doc = await media(p)
    expect(trashCard.kart!.hedefler[0]!.thumb).toBe(doc.thumbnailURL)
    expect(trashCard.kart!.hedefler[0]!.thumb).not.toContain('/api/media/file')

    const [live, draft] = [await guide('published'), await guide('draft')]
    await trashGuide(live)
    await trashGuide(draft)
    const restoreCard = await tool('restoreFromTrash', { collection: 'guides', ids: [live, draft] })
    expect(restoreCard.kart!.hedefler.map((t) => [t.id, t.goesLive])).toEqual([
      [live, true],
      [draft, false],
    ])

    const setCard = await tool('setCategory', { ids: [p], category })
    expect(setCard.kart!.ayrintilar).toEqual({ category: { id: category, title: `Kapak ${key}` } })
    // The row keeps the server-read names too, so a card drawn from it shows them.
    const row = await payload.findByID({ collection: 'agent-actions', id: setCard.kart!.id, depth: 0 })
    expect(row.preview).toEqual({ targets: setCard.kart!.hedefler, details: { category: { id: category, title: `Kapak ${key}` } } })
  })

  it('an editor gets no publish card for another language (decisions 72/86): it could never succeed', async () => {
    const g = await guide('draft')
    expect((await tool('publish', { collection: 'guides', ids: [g], locale: other })).hata).toMatch(/yalnızca yönetici/)
    expect((await payload.count({ collection: 'agent-actions', where: { conversationId: { equals: `card-${stamp}` }, tool: { equals: 'publish' }, 'args.locale': { equals: other } } })).totalDocs).toBe(0)
  })

  it('51 targets are refused through the tool and no card opens; so is a tag that already exists', async () => {
    const ids = Array.from({ length: 51 }, (_, i) => i + 1)
    expect((await tool('approveMedia', { ids })).hata).toMatch(/en çok 50/)
    const tag = await payload.create({ collection: 'tags', locale: tr, data: { name: `Var olan ${key}`, axis: 'setting' } })
    expect((await tool('createTag', { name: `VAR OLAN ${key}`, axis: 'wood' })).hata).toContain(`#${tag.id}`)
    expect((await payload.count({ collection: 'agent-actions', where: { conversationId: { equals: `card-${stamp}` }, tool: { in: ['approveMedia', 'createTag'] } } })).totalDocs).toBe(0)
  })
})

describe('"Evet" runs each card', () => {
  it('restoreFromTrash gives back the pre-trash state: TR live again, the pending EN AI draft still hidden', async () => {
    await expectPendingDraftStaysHidden(
      payload,
      async (id) => {
        await yes('trashDocs', { collection: 'guides', ids: [id] })
        expect(await publicGuide(id)).toBeUndefined()
        await yes('restoreFromTrash', { collection: 'guides', ids: [id] })
        expect((await publicGuide(id))?._status).toBe('published')
      },
      guideIds,
    )
  })

  it('a draft goes back to the trash and comes back a draft', async () => {
    const d = await guide('draft')
    await yes('trashDocs', { collection: 'guides', ids: [d] })
    await yes('restoreFromTrash', { collection: 'guides', ids: [d] })
    const back = await payload.findByID({ collection: 'guides', id: d, draft: true, depth: 0 })
    expect([back._status, back.deletedAt ?? null]).toEqual(['draft', null])
    expect(await publicGuide(d)).toBeUndefined()
  })

  it('publish takes only the card language live; unpublish takes the guide offline', async () => {
    const g = await guide('draft')
    await payload.update({ collection: 'guides', id: g, locale: other, draft: true, data: { title: `[${other}] AI ${key}` } })
    await yes('publish', { collection: 'guides', ids: [g], locale: tr })
    expect((await publicGuide(g))?.title).toMatch(/^Kart yazı/)
    expect((await publicGuide(g, other))?.title ?? null).toBeNull()

    await yes('unpublish', { collection: 'guides', ids: [g] })
    expect(await publicGuide(g)).toBeUndefined()
  })

  it('tags and photos: trash and restore through Payload’s own path', async () => {
    const tag = await payload.create({ collection: 'tags', locale: tr, data: { name: `Çöp etiket ${key}`, axis: 'setting' } })
    await yes('trashDocs', { collection: 'tags', ids: [tag.id] })
    expect((await payload.findByID({ collection: 'tags', id: tag.id, trash: true, depth: 0 })).deletedAt).toBeTruthy()
    await yes('restoreFromTrash', { collection: 'tags', ids: [tag.id] })
    expect((await payload.findByID({ collection: 'tags', id: tag.id, trash: true, depth: 0 })).deletedAt ?? null).toBeNull()
  })

  it('approveMedia approves a photo with Turkish alt text and reports one without it', async () => {
    const [ok, noAlt] = [await photo('pending'), await photo('pending')]
    await payload.update({ collection: 'media', id: noAlt, locale: tr, data: { alt: '' }, context: { skipAi: true } })
    const r = await yes('approveMedia', { ids: [ok, noAlt] })
    expect(r.status).toBe('failed')
    expect(r.targets![0]).toEqual({ id: ok, ok: true })
    expect(r.targets![1]).toMatchObject({ id: noAlt, ok: false })
    expect(r.targets![1]!.error).toMatch(/alt|Alt/)
    expect((await media(ok)).status).toBe('approved')
    expect((await media(noAlt)).status).toBe('pending')
  })

  it('setCategory, addTags (add only) and updateMediaFields write the photo', async () => {
    const p = await photo()
    const category = (await payload.create({ collection: 'categories', locale: tr, draft: true, data: { name: `Yeni yer ${key}` } as never })).id
    created.push({ collection: 'categories', id: category })
    const [t1, t2] = [
      await payload.create({ collection: 'tags', locale: tr, data: { name: `Bir ${key}`, axis: 'setting' } }),
      await payload.create({ collection: 'tags', locale: tr, data: { name: `İki ${key}`, axis: 'wood' } }),
    ]
    await payload.update({ collection: 'media', id: p, locale: tr, data: { tags: [t1.id] }, context: { skipAi: true } })
    await yes('setCategory', { ids: [p], category })
    await yes('addTags', { ids: [p], tags: [t2.id, t1.id] })
    await yes('updateMediaFields', { ids: [p], data: { caption: `Açıklama ${key}`, status: 'hidden' } })
    const doc = await media(p)
    expect(doc.category).toBe(category)
    expect([...(doc.tags as number[])].sort()).toEqual([t1.id, t2.id].sort())
    expect(doc.caption).toBe(`Açıklama ${key}`)
    expect(doc.status).toBe('approved')
  })

  it('a category or tag trashed after the card opened is refused at "Evet"; the photo is not linked to it', async () => {
    const p = await photo()
    const category = (await payload.create({ collection: 'categories', locale: tr, draft: true, data: { name: `Gidecek yer ${key}` } as never })).id
    created.push({ collection: 'categories', id: category })
    const tag = await payload.create({ collection: 'tags', locale: tr, data: { name: `Gidecek ${key}`, axis: 'setting' } })
    const setCard = await tool('setCategory', { ids: [p], category })
    const tagCard = await tool('addTags', { ids: [p], tags: [tag.id] })
    const r = await moveToTrash({ req: await createLocalReq({}, payload), collection: 'categories', id: category })
    expect(r.ok).toBe(true)
    await payload.update({ collection: 'tags', id: tag.id, data: { deletedAt: new Date().toISOString() } })
    for (const id of [setCard.kart!.id, tagCard.kart!.id]) {
      const c = await confirm(id)
      expect(c.status).toBe(404)
      expect(JSON.stringify(c.json)).toContain('Agent.TargetNotFound')
    }
    const doc = await media(p)
    expect(doc.category ?? null).toBeNull()
    expect(doc.tags ?? []).toEqual([])
  })

  it('createTag makes the Turkish tag with the confirmed English name', async () => {
    const r = await yes('createTag', { name: `Teras ${key}`, axis: 'setting', names: { [other]: `Terrace ${key}` } })
    const id = r.targets![0]!.id
    expect((await payload.findByID({ collection: 'tags', id, locale: tr, depth: 0 })).name).toBe(`Teras ${key}`)
    expect((await payload.findByID({ collection: 'tags', id, locale: other, fallbackLocale: false, depth: 0 })).name).toBe(`Terrace ${key}`)
  })
})
