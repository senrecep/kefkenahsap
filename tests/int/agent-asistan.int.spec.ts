// #384 (decision 104): the full Asistan screen's server side. Chats are saved per user when an answer ends (only the
// owner reads them, nobody writes them over REST); "Geri al" opens the reverse of a finished action as a new card,
// built from the stored row, for its owner only.
import { createLocalReq, getPayload, handleEndpoints, type Payload } from 'payload'
import sharp from 'sharp'
import { SystemDateTimeProvider } from 'tsentials/time'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { routing } from '@/i18n/routing'
import { openAgentAction } from '@/lib/agent/confirm'
import config from '@/payload.config'

let payload: Payload
const stamp = Date.now()
const tr = routing.defaultLocale
const mediaIds: number[] = []
const guideIds: number[] = []
const runIds: number[] = []
const users: Record<'admin' | 'editor' | 'editor2', { id: number; token: string; doc: unknown }> = {} as never

const call = async (who: keyof typeof users | 'anon', method: string, url: string, body?: unknown) => {
  const res = await handleEndpoints({
    config,
    request: new Request(`http://localhost:3000/api${url}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      headers: { 'Content-Type': 'application/json', ...(who === 'anon' ? {} : { Authorization: `JWT ${users[who].token}` }) },
    }),
  })
  const text = await res.text()
  let json: Record<string, unknown> = {}
  try {
    json = JSON.parse(text) as Record<string, unknown>
  } catch {
    // a UI message stream, not JSON
  }
  return { status: res.status, json, text }
}
const reqFor = (who: keyof typeof users) => createLocalReq({ user: users[who].doc as never, locale: tr }, payload)
const userMsg = (id: string, text: string) => ({ id, role: 'user', parts: [{ type: 'text', text }] })

async function savedChat(conversationId: string, userId: number, minMessages: number) {
  for (let i = 0; i < 60; i++) {
    const { docs } = await payload.find({ collection: 'agent-conversations', where: { and: [{ conversationId: { equals: conversationId } }, { user: { equals: userId } }] }, depth: 0 })
    if (docs.length && (docs[0]!.messages as unknown[]).length >= minMessages) return docs
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error(`chat ${conversationId} never saved`)
}

async function photo() {
  const k = `int-asistan-${stamp}-${mediaIds.length}`
  const data = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 90, g: 80, b: 60 } } }).webp().toBuffer()
  const doc = await payload.create({
    collection: 'media',
    locale: tr,
    data: { seoFilename: k, title: `Asistan ${k}`, alt: `Ahşap deck ${k}`, status: 'approved' } as never,
    file: { data, mimetype: 'image/webp', name: `${k}.webp`, size: data.length },
    context: { skipAi: true },
  })
  mediaIds.push(doc.id)
  return doc.id
}
const trashedAt = async (id: number) => (await payload.findByID({ collection: 'media', id, depth: 0, trash: true })).deletedAt ?? null

beforeAll(async () => {
  payload = await getPayload({ config: await config })
  for (const who of ['admin', 'editor', 'editor2'] as const) {
    const email = `asistan-${who}-${stamp}@example.test`
    const password = `P-${stamp}-${who}`
    const doc = await payload.create({ collection: 'users', data: { email, password, role: who === 'admin' ? 'admin' : 'editor' } as never })
    users[who] = { id: doc.id, doc: { ...doc, collection: 'users' }, token: (await payload.login({ collection: 'users', data: { email, password } })).token! }
  }
})
afterAll(async () => {
  const mine = { user: { in: Object.values(users).map((u) => u.id) } }
  await payload.delete({ collection: 'agent-conversations', where: mine }).catch(() => {})
  await payload.delete({ collection: 'agent-actions', where: mine }).catch(() => {})
  for (const id of runIds) await payload.delete({ collection: 'ai-runs', id }).catch(() => {})
  for (const id of guideIds) await payload.delete({ collection: 'guides', id, trash: true }).catch(() => {})
  for (const id of mediaIds) await payload.delete({ collection: 'media', id, trash: true }).catch(() => {})
  for (const u of Object.values(users)) await payload.delete({ collection: 'users', id: u.id }).catch(() => {})
})

describe('chat history (Geçmiş)', () => {
  const id = `asistan-${stamp}-a`

  it('an answer saves the chat for its user, titled by the first message; the next message updates the same row', async () => {
    const first = await call('editor', 'POST', '/ai/agent', { id, messages: [userMsg('u1', 'Onay bekleyen fotoğrafları göster')] })
    expect(first.status).toBe(200)
    const [row] = await savedChat(id, users.editor.id, 2)
    expect(row!.title).toBe('Onay bekleyen fotoğrafları göster')
    const msgs = row!.messages as { role: string; parts: { type: string; text?: string }[] }[]
    expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(msgs[1]!.parts.some((p) => p.type === 'text' && p.text === 'Tamam.')).toBe(true)

    await call('editor', 'POST', '/ai/agent', { id, messages: [...msgs, userMsg('u2', 'Teşekkürler')] })
    const rows = await savedChat(id, users.editor.id, 4)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.id).toBe(row!.id)
    expect(rows[0]!.title).toBe('Onay bekleyen fotoğrafları göster')
  })

  it('only the owner reads it (REST and Local API, admin included); REST cannot create, change or delete one', async () => {
    const [row] = await savedChat(id, users.editor.id, 2)
    const own = await call('editor', 'GET', `/agent-conversations?where[conversationId][equals]=${id}`)
    expect((own.json.docs as unknown[]).length).toBe(1)
    for (const who of ['editor2', 'admin'] as const) {
      const list = await call(who, 'GET', `/agent-conversations?where[conversationId][equals]=${id}`)
      expect(list.status).toBe(200)
      expect(list.json.docs).toEqual([])
      expect((await call(who, 'GET', `/agent-conversations/${row!.id}`)).status).toBe(404)
      const local = await payload.find({ collection: 'agent-conversations', where: { id: { equals: row!.id } }, overrideAccess: false, req: await reqFor(who) })
      expect(local.docs).toEqual([])
    }
    expect((await call('anon', 'GET', '/agent-conversations')).status).toBe(403)
    expect((await call('editor', 'POST', '/agent-conversations', { conversationId: 'x', title: 'x', messages: [], user: users.editor.id })).status).toBe(403)
    expect((await call('editor', 'PATCH', `/agent-conversations/${row!.id}`, { title: 'değişti' })).status).toBe(403)
    expect((await call('editor', 'DELETE', `/agent-conversations/${row!.id}`)).status).toBe(403)
  })

  it("someone else's chat id makes a row of one's own; the owner's row is untouched", async () => {
    const [before] = await savedChat(id, users.editor.id, 2)
    await call('editor2', 'POST', '/ai/agent', { id, messages: [userMsg('x1', 'Başkasının sohbeti')] })
    const [mine] = await savedChat(id, users.editor2.id, 2)
    expect(mine!.id).not.toBe(before!.id)
    const [after] = await savedChat(id, users.editor.id, 2)
    expect(after!.title).toBe(before!.title)
    expect(after!.messages).toEqual(before!.messages)
  })
})

describe('POST /api/ai/agent/undo (Geri al)', () => {
  const undo = (who: keyof typeof users | 'anon', id: unknown) => call(who, 'POST', '/ai/agent/undo', { id })
  const confirm = (who: keyof typeof users, id: unknown) => call(who, 'POST', '/ai/agent/confirm', { id })
  async function open(who: keyof typeof users, tool: string, args: unknown) {
    const r = await openAgentAction({ req: await reqFor(who), tool, args, conversationId: `asistan-${stamp}`, clock: SystemDateTimeProvider })
    if (!r.ok) throw new Error(`open failed: ${r.errors[0]!.code}`)
    return r.value.id
  }

  it('trash → Geri al opens a restore card for the owner only; its "Evet" brings the photos back', async () => {
    const [a, b] = [await photo(), await photo()]
    const id = await open('editor', 'trashDocs', { collection: 'media', ids: [a, b] })
    // Not done yet: nothing to undo.
    expect((await undo('editor', id)).json.code).toBe('Agent.NotExecuted')
    expect((await confirm('editor', id)).status).toBe(200)
    expect(await trashedAt(a)).not.toBeNull()

    for (const who of ['editor2', 'admin'] as const) {
      const r = await undo(who, id)
      expect(r.status).toBe(403)
      expect(r.json.code).toBe('Agent.NotYours')
    }
    expect((await undo('anon', id)).status).toBe(401)

    const r = await undo('editor', id)
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ tool: 'restoreFromTrash', args: { collection: 'media', ids: [a, b] } })
    expect((r.json.targets as { id: number }[]).map((t) => t.id)).toEqual([a, b])
    const card = await payload.findByID({ collection: 'agent-actions', id: r.json.id as number, depth: 0 })
    expect(card.status).toBe('pending')
    // Still in the trash until "Evet"; another user cannot run the new card either.
    expect(await trashedAt(a)).not.toBeNull()
    expect((await confirm('editor2', r.json.id)).status).toBe(403)
    expect((await confirm('editor', r.json.id)).status).toBe(200)
    expect([await trashedAt(a), await trashedAt(b)]).toEqual([null, null])
  })

  it('an action with no stored previous state is refused', async () => {
    const m = await photo()
    const id = await open('editor', 'approveMedia', { ids: [m] })
    expect((await confirm('editor', id)).status).toBe(200)
    const r = await undo('editor', id)
    expect(r.status).toBe(400)
    expect(r.json.code).toBe('Agent.NotUndoable')
  })

  it("a draft the agent started goes to the trash once its run wrote it; someone else's run is not found", async () => {
    const guide = await payload.create({ collection: 'guides', locale: tr, draft: true, data: { title: `Asistan taslak ${stamp}` } })
    guideIds.push(guide.id)
    const run = async (user: number, resultRef?: string) => {
      const r = await payload.create({ collection: 'ai-runs', depth: 0, data: { kind: 'wizardGuide', status: resultRef ? 'ready' : 'running', input: { topic: 'x', notes: [], mediaIds: [] }, user, resultRef } })
      runIds.push(r.id)
      return r.id
    }
    const row = async (runId: number) =>
      (
        await payload.create({
          collection: 'agent-actions',
          depth: 0,
          data: { status: 'executed', tool: 'createGuideDraft', args: {}, argsHash: 'x', result: { runId, status: 'queued' }, user: users.editor.id, expiresAt: new Date().toISOString() },
        })
      ).id

    const early = await undo('editor', await row(await run(users.editor.id)))
    expect(early.status).toBe(409)
    expect(early.json.code).toBe('Agent.DraftNotReady')

    const theirs = await undo('editor', await row(await run(users.editor2.id, `guides:${guide.id}`)))
    expect(theirs.status).toBe(404)

    const r = await undo('editor', await row(await run(users.editor.id, `guides:${guide.id}`)))
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ tool: 'trashDocs', args: { collection: 'guides', ids: [guide.id] } })
  })
})
