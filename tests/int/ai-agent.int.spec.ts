// #306: POST /api/ai/agent with the fake provider and the six read-only tools (the draft tools, #308, have their own spec). Pins: tools read as the signed-in user
// and never see the trash (only listTrash does), the 7th step never runs, a full agent cap stops the message (before it
// starts, or between steps), and no tool writes anything. One ai_usage row per message.
import { sql } from '@payloadcms/db-postgres'
import { APICallError } from 'ai'
import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { createLocalReq, getPayload, handleEndpoints, type Payload, type PayloadRequest } from 'payload'
import sharp from 'sharp'
import { SystemDateTimeProvider } from 'tsentials/time'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { RESULT_CLOSE, RESULT_OPEN } from '@/ai/agent/result'
import { AGENT_MAX_STEPS } from '@/ai/agent/run'
import { agentTools } from '@/ai/agent/tools'
import { GetDocInput } from '@/ai/agent/tools/getDoc'
import { FAKE_COST_USD, fakeAgent } from '@/ai/fake'
import { resolveChain } from '@/ai/models'
import { alertKey } from '@/ai/budget'
import { monthSpentUsd } from '@/ai/reserve'
import config from '@/payload.config'

let payload: Payload
const stamp = Date.now()
const key = `agentkey${stamp}`
const conv = (tag: string) => `agent-int-${stamp}-${tag}`
const mediaIds: number[] = []
const userIds: number[] = []
let categoryId: number
let token = ''
let editorReq: PayloadRequest
let anonReq: PayloadRequest
const photos: Record<'approved' | 'pending' | 'trashed', number> = { approved: 0, pending: 0, trashed: 0 }
const db = () => (payload.db as unknown as PostgresAdapter).drizzle

async function photo(status: 'approved' | 'pending', tag: string) {
  const data = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 90, g: 80, b: 60 } } }).webp().toBuffer()
  const doc = await payload.create({
    collection: 'media',
    locale: 'tr',
    data: { seoFilename: `${key}-${tag}`, title: `Deck ${key} ${tag}`, alt: `Ahşap deck ${tag}`, status } as never,
    file: { data, mimetype: 'image/webp', name: `${key}-${tag}.webp`, size: data.length },
    context: { skipAi: true },
  })
  mediaIds.push(doc.id)
  return doc.id
}

/** A tool's answer as the model gets it: JSON between the delimiters. */
async function call(req: PayloadRequest, name: keyof ReturnType<typeof agentTools>, input: object) {
  const t = agentTools(req)[name] as unknown as { execute: (i: object, o: object) => Promise<string> }
  const out = await t.execute(input, { toolCallId: 't', messages: [] })
  expect(out.startsWith(`${RESULT_OPEN}\n`) && out.endsWith(`\n${RESULT_CLOSE}`)).toBe(true)
  return JSON.parse(out.slice(RESULT_OPEN.length + 1, -(RESULT_CLOSE.length + 1)))
}
const ids = (r: { items: { id: number }[] }) => r.items.map((i) => i.id)

async function post(body: object) {
  return handleEndpoints({
    config,
    request: new Request('http://localhost:3000/api/ai/agent', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Authorization: `JWT ${token}` },
    }),
  })
}
const say = (id: string, text: string) => ({ id, messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text }] }] })

/** The message's ai_usage rows, once the stream is drained and the row settled. */
async function usageRows(conversationId: string) {
  for (let i = 0; i < 50; i++) {
    const { docs } = await payload.find({ collection: 'ai-usage', where: { conversationId: { equals: conversationId } }, depth: 0 })
    if (docs.length && docs.every((d) => d.state === 'settled')) return docs
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error(`ai_usage for ${conversationId} never settled`)
}

/**
 * Row count and newest updated_at of every table the tools read (content collections and globals, with their locale,
 * relation and version tables). Not ai_usage (settle writes there), nor tables an earlier test file may still write
 * to in the background (outgoing e-mails of a publish notification, jobs).
 */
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

const agentSpent = async () =>
  Number(((await db().execute(sql`SELECT COALESCE(SUM("cost_usd"), 0) AS s FROM "ai_usage" WHERE "source" = 'agent' AND "created_at" >= date_trunc('month', now() AT TIME ZONE 'UTC')`)).rows[0] as { s: string }).s)

const monthSpent = () => monthSpentUsd(payload, SystemDateTimeProvider)

beforeAll(async () => {
  payload = await getPayload({ config: await config })
  await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 1000, agentMonthlyCapUsd: 1000 } })
  const email = `agent-editor-${stamp}@example.test`
  const password = `P-${stamp}-editor`
  const editor = await payload.create({ collection: 'users', data: { email, password, role: 'editor' } as never })
  userIds.push(editor.id)
  token = (await payload.login({ collection: 'users', data: { email, password } })).token!
  editorReq = await createLocalReq({ user: { ...editor, collection: 'users' } as never }, payload)
  anonReq = await createLocalReq({}, payload)

  photos.approved = await photo('approved', 'a')
  photos.pending = await photo('pending', 'p')
  photos.trashed = await photo('approved', 't')
  await payload.update({ collection: 'media', id: photos.trashed, data: { deletedAt: new Date().toISOString() } as never, context: { skipAi: true } })
  categoryId = (await payload.create({ collection: 'categories', locale: 'tr', draft: true, data: { name: `Kategori ${key}`, cover: photos.approved } as never })).id
})
afterEach(async () => {
  fakeAgent.respond = undefined
  // A failed limit test must not leave its low budget or cap to the next test.
  await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 1000, agentMonthlyCapUsd: 1000 } })
})
afterAll(async () => {
  await db().execute(sql`DELETE FROM "ai_usage" WHERE "conversation_id" LIKE ${`agent-int-${stamp}-%`} OR "doc_ref" = ${key}`)
  await payload.delete({ collection: 'categories', id: categoryId }).catch(() => {})
  for (const id of mediaIds) await payload.delete({ collection: 'media', id, trash: true }).catch(() => {})
  for (const id of userIds) await payload.delete({ collection: 'users', id }).catch(() => {})
  await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 10, agentMonthlyCapUsd: 10 } })
})

describe('agent read tools (#306)', () => {
  it('read as the signed-in user: the public would not see a pending photo, the editor does; the trash is not searched', async () => {
    expect(ids(await call(editorReq, 'searchMedia', { q: key, limit: 24 })).sort()).toEqual([photos.approved, photos.pending].sort())
    // Same tool, no user: Payload's access rules apply (overrideAccess: false), so only the approved photo comes back.
    expect(ids(await call(anonReq, 'searchMedia', { q: key, limit: 24 }))).toEqual([photos.approved])
  })
  it('getDoc returns only the allow-listed fields and never a trashed record; users/leads/settings are not readable', async () => {
    const doc = await call(editorReq, 'getDoc', { collection: 'media', id: photos.pending })
    expect(doc).toMatchObject({ collection: 'media', id: photos.pending, status: 'pending', title: `Deck ${key} p` })
    for (const hidden of ['aiFailure', 'i18nSync', 'legacy', 'seedKey', 'filename', 'sizes']) expect(doc).not.toHaveProperty(hidden)
    expect(await call(editorReq, 'getDoc', { collection: 'media', id: photos.trashed })).toEqual({ hata: 'Kayıt bulunamadı.' })
    for (const collection of ['users', 'leads', 'lead-photos', 'outgoing-emails', 'ai-usage', 'regions', 'email-templates'])
      expect(GetDocInput.safeParse({ collection, id: 1 }).success).toBe(false)
  })
  it('whereUsed lists where a photo is shown; a trashed photo is not found', async () => {
    const used = await call(editorReq, 'whereUsed', { mediaId: photos.approved })
    expect(used.uses).toContainEqual({ collection: 'categories', id: categoryId, title: `Kategori ${key}`, field: 'cover' })
    expect(await call(editorReq, 'whereUsed', { mediaId: photos.trashed })).toEqual({ hata: 'Fotoğraf bulunamadı.' })
  })
  it('the trash shows only in listTrash', async () => {
    const trash = await call(editorReq, 'listTrash', {})
    expect(trash.items).toContainEqual(expect.objectContaining({ collection: 'media', id: photos.trashed }))
    expect(ids(trash)).not.toContain(photos.approved)
    expect(ids(await call(editorReq, 'listCategories', {}))).toContain(categoryId)
  })
})

describe('POST /api/ai/agent (#306)', () => {
  it('runs all six tools in one step without writing anything; one ai_usage row, settled at the real cost', async () => {
    const before = await snapshot()
    expect(Object.keys(before)).toEqual(expect.arrayContaining(['media', 'categories', '_categories_v', 'tags']))
    fakeAgent.calls = 0
    fakeAgent.respond = (n) =>
      n === 0
        ? [
            { toolName: 'searchMedia', input: { q: key } },
            { toolName: 'getDoc', input: { collection: 'media', id: photos.pending } },
            { toolName: 'whereUsed', input: { mediaId: photos.approved } },
            { toolName: 'listCategories', input: {} },
            { toolName: 'listTags', input: {} },
            { toolName: 'listTrash', input: {} },
          ]
        : []
    const res = await post(say(conv('all'), 'Neler var?'))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/event-stream')
    const stream = await res.text()
    expect(stream).toContain('Tamam.')
    expect(stream).not.toContain('"type":"error"')
    expect(fakeAgent.calls).toBe(2)
    // Step 2 was sent the results of all six tools.
    const sent = JSON.stringify(fakeAgent.prompts.at(-1))
    expect(new Set(sent.match(/"toolName":"(\w+)"/g)).size).toBe(6)
    // All six succeeded side by side on the shared request (a failed read would answer {"hata": ...}).
    expect(sent).not.toContain('hata')
    expect(await snapshot()).toEqual(before)
    const rows = await usageRows(conv('all'))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ source: 'agent', task: 'agent', ok: true, user: userIds[0] })
    expect(rows[0]!.costUsd).toBeCloseTo(2 * FAKE_COST_USD, 10)
  })

  it(`a model that keeps calling tools gets ${AGENT_MAX_STEPS} calls, never a 7th`, async () => {
    fakeAgent.calls = 0
    fakeAgent.respond = () => [{ toolName: 'listTags', input: {} }]
    const res = await post(say(conv('steps'), 'Etiketleri say'))
    await res.text()
    expect(fakeAgent.calls).toBe(AGENT_MAX_STEPS)
    const rows = await usageRows(conv('steps'))
    expect(rows).toHaveLength(1)
    expect(rows[0]!.costUsd).toBeCloseTo(AGENT_MAX_STEPS * FAKE_COST_USD, 10)
  })

  it('a full agent cap refuses the message before anything streams (403, no model call)', async () => {
    await payload.updateGlobal({ slug: 'aiSettings', data: { agentMonthlyCapUsd: await agentSpent() } })
    fakeAgent.calls = 0
    const res = await post(say(conv('cap-full'), 'Merhaba'))
    expect(res.status).toBe(403)
    expect(((await res.json()) as { code: string }).code).toBe('AI.AgentCapReached')
    expect(fakeAgent.calls).toBe(0)
  })

  it('when the cap fills during a message, the next step does not run and the client is told why', async () => {
    await payload.updateGlobal({ slug: 'aiSettings', data: { agentMonthlyCapUsd: (await agentSpent()) + 1 } })
    fakeAgent.calls = 0
    fakeAgent.respond = async (n) => {
      // Another agent message spends the rest of the cap while this one's first step runs. $2 against a $1 rest: a
      // float-rounded cap (0.5712 + 1 = 1.5712000000000002) must not leave a hair of room ("Insufficient", not "Reached").
      if (n === 0)
        await db().execute(sql`
          INSERT INTO "ai_usage" ("task", "cost_usd", "state", "source", "doc_ref", "created_at", "updated_at")
          VALUES ('agent', 2, 'settled', 'agent', ${key}, now(), now())`)
      return [{ toolName: 'listCategories', input: {} }]
    }
    const res = await post(say(conv('cap-mid'), 'Kategoriler'))
    expect(res.status).toBe(200)
    const stream = await res.text()
    expect(fakeAgent.calls).toBe(1)
    expect(stream).toContain('"stoppedBy":"AI.AgentCapReached"')
    const rows = await usageRows(conv('cap-mid'))
    expect(rows[0]!.costUsd).toBeCloseTo(FAKE_COST_USD, 10)
  })

  it('a cap with some room left, but not enough for this message, says so (403 AI.AgentCapInsufficient, no model call)', async () => {
    await payload.updateGlobal({ slug: 'aiSettings', data: { agentMonthlyCapUsd: (await agentSpent()) + 0.000001 } })
    fakeAgent.calls = 0
    const res = await post(say(conv('cap-short'), 'Merhaba'))
    expect(res.status).toBe(403)
    expect(((await res.json()) as { code: string }).code).toBe('AI.AgentCapInsufficient')
    expect(fakeAgent.calls).toBe(0)
  })

  it('a full monthly budget refuses the message before anything streams (403, no model call)', async () => {
    await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: await monthSpent() } })
    fakeAgent.calls = 0
    const res = await post(say(conv('budget-full'), 'Merhaba'))
    expect(res.status).toBe(403)
    expect(((await res.json()) as { code: string }).code).toBe('AI.BudgetExceeded')
    expect(fakeAgent.calls).toBe(0)
  })

  it('when the monthly budget fills during a message, the next step does not run and the client is told why', async () => {
    await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: (await monthSpent()) + 1 } })
    fakeAgent.calls = 0
    fakeAgent.respond = async (n) => {
      // A background job (not the agent: the cap stays free) spends the rest of the budget during step 1 ($2, as above).
      if (n === 0)
        await db().execute(sql`
          INSERT INTO "ai_usage" ("task", "cost_usd", "state", "source", "doc_ref", "created_at", "updated_at")
          VALUES ('tagImage', 2, 'settled', 'job', ${key}, now(), now())`)
      return [{ toolName: 'listCategories', input: {} }]
    }
    const res = await post(say(conv('budget-mid'), 'Kategoriler'))
    expect(res.status).toBe(200)
    const stream = await res.text()
    expect(fakeAgent.calls).toBe(1)
    expect(stream).toContain('"stoppedBy":"AI.BudgetExceeded"')
  })

  it('#271: an agent message that takes the month past 80 % of the budget e-mails the owner; one refused for too little budget sends the 100 % alert', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test')
    vi.stubEnv('LEADS_NOTIFY_EMAIL', 'sahip@test.local')
    const send = vi.spyOn(payload, 'sendEmail').mockResolvedValue(undefined as never)
    const keys: string[] = []
    try {
      // Another source spends 100 $; the budget leaves this message ~(spent+100)/9 $ (far above a step's worst case), and 90 % is used.
      await db().execute(sql`
        INSERT INTO "ai_usage" ("task", "cost_usd", "state", "source", "doc_ref", "created_at", "updated_at")
        VALUES ('tagImage', 100, 'settled', 'job', ${key}, now(), now())`)
      const budget = Math.round(((await monthSpent()) / 0.9) * 100) / 100 + 0.01
      await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: budget } })
      keys.push(alertKey(SystemDateTimeProvider, 80, budget), alertKey(SystemDateTimeProvider, 100, budget))
      expect(send).not.toHaveBeenCalled()
      await (await post(say(conv('alert80'), 'Merhaba'))).text()
      await usageRows(conv('alert80'))
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
      expect((send.mock.calls[0]![0] as { subject: string }).subject).toContain('%80')

      // Not enough budget left for this message (a full one is refused earlier, by the gate): the refusal sends the 100 % alert.
      const full = (await monthSpent()) + 0.000001
      await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: full } })
      keys.push(alertKey(SystemDateTimeProvider, 80, full), alertKey(SystemDateTimeProvider, 100, full))
      send.mockClear()
      const refused = await post(say(conv('alert100'), 'Merhaba'))
      expect(refused.status).toBe(403)
      expect(((await refused.json()) as { code: string }).code).toBe('AI.BudgetInsufficient')
      expect(send.mock.calls.map(([m]) => (m as { subject: string }).subject).some((t) => t.startsWith('AI bütçesi doldu'))).toBe(true)
    } finally {
      send.mockRestore()
      vi.unstubAllEnvs()
      for (const k of keys) await db().execute(sql`UPDATE "ai_settings" SET "alerts_sent" = "alerts_sent" - ${k}::text`)
    }
  })

  it('a step every model fails is tried once per chain model (no SDK retry) and stays counted at its reservation', async () => {
    const settings = await payload.findGlobal({ slug: 'aiSettings' })
    const chain = resolveChain('agent', { agent: settings.agent }, process.env)
    fakeAgent.calls = 0
    fakeAgent.respond = () => {
      throw new APICallError({ message: 'overloaded', url: 'fake', requestBodyValues: {}, statusCode: 503, isRetryable: true })
    }
    const res = await post(say(conv('fail'), 'Merhaba'))
    await res.text()
    expect(fakeAgent.calls).toBe(chain.length)
    const rows = await usageRows(conv('fail'))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ ok: false })
    // No step finished, so the real cost is unknown: a failed start may still bill, the reserved worst case stays.
    expect(rows[0]!.costUsd).toBeGreaterThan(0)
  })

  it('refuses a body whose last message is not the user\'s text (400, nothing reserved)', async () => {
    const bad = await post({ messages: [{ id: 'x', role: 'assistant', parts: [{ type: 'text', text: 'x' }] }] })
    expect(bad.status).toBe(400)
    expect(((await bad.json()) as { code: string }).code).toBe('Agent.BadRequest')
  })
})
