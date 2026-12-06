// #308: the agent's draft tools against the fake provider. Each create tool only starts a wizard run (the job makes a
// draft or keeps the text on the run); updateFields writes a TR draft of a drafts collection, field by field. Nothing
// they do changes what the public reads; media, tags and references are refused (cards only, #309).
import { createLocalReq, getPayload, type Payload, type PayloadRequest } from 'payload'
import sharp from 'sharp'
import { SystemDateTimeProvider } from 'tsentials/time'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { RESULT_CLOSE, RESULT_OPEN } from '@/ai/agent/result'
import { AI_MESSAGES } from '@/ai/guard'
import { reserveBudget } from '@/ai/reserve'
import { agentTools } from '@/ai/agent/tools'
import { UpdateFieldsInput } from '@/ai/agent/tools/updateFields'
import { WIZARD_QUEUE } from '@/ai/wizard/runs'
import { routing } from '@/i18n/routing'
import config from '@/payload.config'

const stamp = Date.now()
const tr = routing.defaultLocale
let payload: Payload
let editorReq: PayloadRequest
let anonReq: PayloadRequest
let editorId: number
const photos: Record<'approved' | 'pending', number> = { approved: 0, pending: 0 }
const extraUsers: number[] = []
const rateRef = `agent-draft-rate:${stamp}`
const made: { collection: 'guides' | 'projects' | 'categories' | 'media' | 'tags' | 'references' | 'ai-runs'; id: number }[] = []
const price = { min: 1500, max: 2500, unit: 'm2', currency: 'TRY' }

async function call(req: PayloadRequest, name: string, input: object) {
  const t = (agentTools(req) as Record<string, unknown>)[name] as { execute: (i: object, o: object) => Promise<string> }
  const out = await t.execute(input, { toolCallId: 't', messages: [] })
  expect(out.startsWith(`${RESULT_OPEN}\n`) && out.endsWith(`\n${RESULT_CLOSE}`)).toBe(true)
  return JSON.parse(out.slice(RESULT_OPEN.length + 1, -(RESULT_CLOSE.length + 1)))
}
const runJobs = () => payload.jobs.run({ queue: WIZARD_QUEUE, limit: 10 })
const run = (id: number) => payload.findByID({ collection: 'ai-runs', id, depth: 0 })
const publicCount = async (collection: 'guides' | 'projects' | 'categories') =>
  (await payload.count({ collection, req: anonReq, overrideAccess: false })).totalDocs

async function photo(status: 'approved' | 'pending', tag: string) {
  const data = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 90, g: 80, b: 60 } } }).webp().toBuffer()
  const doc = await payload.create({
    collection: 'media',
    locale: tr,
    data: { seoFilename: `agent-draft-${stamp}-${tag}`, title: `Deck ${tag}`, alt: `Ahşap deck ${tag}`, status } as never,
    file: { data, mimetype: 'image/webp', name: `agent-draft-${stamp}-${tag}.webp`, size: data.length },
    context: { skipAi: true },
  })
  made.push({ collection: 'media', id: doc.id })
  return doc.id
}

const publishedCategory = async (tag: string) => {
  const c = await payload.create({
    collection: 'categories',
    locale: tr,
    data: { name: `Deck ${tag} ${stamp}`, slug: `agent-${tag}-${stamp}`, shortDesc: 'Yayındaki kısa açıklama', priceGuide: price, _status: 'published' } as never,
  })
  made.push({ collection: 'categories', id: c.id })
  return c
}

beforeAll(async () => {
  payload = await getPayload({ config: await config })
  const editor = await payload.create({ collection: 'users', data: { email: `agent-draft-${stamp}@test.local`, password: `P-${stamp}-x`, role: 'editor' } as never })
  editorId = editor.id
  editorReq = await createLocalReq({ user: { ...editor, collection: 'users' } as never }, payload)
  anonReq = await createLocalReq({}, payload)
  photos.approved = await photo('approved', 'a')
  photos.pending = await photo('pending', 'p')
  await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 1000 } })
})

afterAll(async () => {
  const runs = made.filter((m) => m.collection === 'ai-runs').map((m) => m.id)
  await payload.delete({ collection: 'ai-usage', where: { docRef: { in: runs.map((id) => `ai-runs:${id}`) } } }).catch(() => {})
  for (const m of [...made].reverse()) await payload.delete({ collection: m.collection, id: m.id, ...(m.collection === 'media' ? { trash: true } : {}) } as never).catch(() => {})
  await payload.delete({ collection: 'ai-usage', where: { docRef: { equals: rateRef } } }).catch(() => {})
  for (const id of [editorId, ...extraUsers]) await payload.delete({ collection: 'users', id }).catch(() => {})
  await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 10 } })
})

describe('agent create tools (#308)', () => {
  it('createGuideDraft starts a guide run; the job makes a draft the public never reads; a taken slug gets -2', async () => {
    const topic = `Havuz kenarı deck ${stamp}`
    const before = await publicCount('guides')
    const first = await call(editorReq, 'createGuideDraft', { topic, notes: ['İroko kullanıyoruz'], mediaIds: [photos.approved] })
    const second = await call(editorReq, 'createGuideDraft', { topic })
    for (const r of [first, second]) {
      expect(r).toMatchObject({ status: 'queued', preview: `/admin/yeni-yazi?run=${r.runId}` })
      made.push({ collection: 'ai-runs', id: r.runId })
    }
    await runJobs()
    const refs = await Promise.all([first, second].map(async (r) => (await run(r.runId)).resultRef))
    const guides = await Promise.all(
      refs.map((ref) => {
        const [collection, id] = ref!.split(':')
        expect(collection).toBe('guides')
        made.push({ collection: 'guides', id: Number(id) })
        return payload.findByID({ collection: 'guides', id: Number(id), locale: tr, draft: true, depth: 0 })
      }),
    )
    // The fake answers `_status: 'published'`; the job builds the guide field by field.
    expect(guides.map((g) => g._status)).toEqual(['draft', 'draft'])
    // The two jobs run side by side, so either one may get the plain slug.
    const base = `havuz-kenari-deck-${stamp}`
    expect(guides.map((g) => g.slug).sort()).toEqual([base, `${base}-2`])
    expect(await publicCount('guides')).toBe(before)
  })

  it('createProjectDraft starts a project run; the project is a draft the public never reads', async () => {
    const before = await publicCount('projects')
    const r = await call(editorReq, 'createProjectDraft', { narration: "Beykoz'da 40 m² iroko deck yaptık.", mediaIds: [photos.approved] })
    // #301's project wizard is in the chain: the project run previews there, like the guide and category runs.
    expect(r).toMatchObject({ status: 'queued', preview: `/admin/yeni-proje?run=${r.runId}` })
    made.push({ collection: 'ai-runs', id: r.runId })
    // #384: the answer carries its audit row, which "Geri al" points to.
    const audit = await payload.findByID({ collection: 'agent-actions', id: r.islem, depth: 0 })
    expect(audit).toMatchObject({ tool: 'createProjectDraft', status: 'executed', result: { runId: r.runId } })
    await runJobs()
    const ref = (await run(r.runId)).resultRef!
    expect(ref).toMatch(/^projects:\d+$/)
    const id = Number(ref.split(':')[1])
    made.push({ collection: 'projects', id })
    expect((await payload.findByID({ collection: 'projects', id, locale: tr, draft: true, depth: 0 }))._status).toBe('draft')
    expect(await publicCount('projects')).toBe(before)
  })

  it('draftCategoryText keeps the text on the run; the category itself does not change until "Taslağı kaydet"', async () => {
    const c = await publishedCategory('cat')
    const r = await call(editorReq, 'draftCategoryText', { categoryId: c.id, notes: ['Çam ve iroko'] })
    expect(r).toMatchObject({ status: 'queued', preview: `/admin/kategori-metni?run=${r.runId}` })
    made.push({ collection: 'ai-runs', id: r.runId })
    await runJobs()
    expect((await run(r.runId)).status).toBe('ready')
    const draft = await payload.findByID({ collection: 'categories', id: c.id, locale: tr, draft: true, depth: 0 })
    expect([draft._status, draft.shortDesc]).toEqual(['published', 'Yayındaki kısa açıklama'])
  })

  it('a refused input comes back as a Turkish note, and nothing is started', async () => {
    const runs = (await payload.count({ collection: 'ai-runs' })).totalDocs
    expect(await call(editorReq, 'draftCategoryText', { categoryId: 987654321 })).toEqual({ hata: 'Bir kategori seçin.' })
    expect(await call(editorReq, 'createProjectDraft', { narration: 'Deck', mediaIds: [] })).toEqual({ hata: 'Projeye en az bir fotoğraf seçin.' })
    expect(await call(anonReq, 'createGuideDraft', { topic: 'Deck' })).toEqual({ hata: 'Bu işlem için yönetim paneline giriş yapın.' })
    expect((await payload.count({ collection: 'ai-runs' })).totalDocs).toBe(runs)
  })

  it('a wizard run started by the agent is held to the per-user AI rate limit, like POST /api/ai/runs', async () => {
    const u = await payload.create({ collection: 'users', data: { email: `agent-draft-rate-${stamp}@test.local`, password: `P-${stamp}-x`, role: 'editor' } as never })
    extraUsers.push(u.id)
    const req = await createLocalReq({ user: { ...u, collection: 'users' } as never }, payload)
    // 10 requests in the window (AI_RATE_LIMIT), e.g. the agent message itself and earlier buttons.
    for (let i = 0; i < 10; i++) expect((await reserveBudget(payload, { task: 'translate', source: 'button', userId: u.id, docRef: rateRef, estimateUsd: 0.001, budgetUsd: null, clock: SystemDateTimeProvider })).ok).toBe(true)
    const runs = (await payload.count({ collection: 'ai-runs' })).totalDocs
    expect(await call(req, 'createGuideDraft', { topic: 'Deck' })).toEqual({ hata: AI_MESSAGES['AI.RateLimited']!.message })
    expect((await payload.count({ collection: 'ai-runs' })).totalDocs).toBe(runs)
  })

  it("the user's queued/running wizard runs count against the rate limit, so the agent cannot queue past it", async () => {
    const u = await payload.create({ collection: 'users', data: { email: `agent-draft-pending-${stamp}@test.local`, password: `P-${stamp}-x`, role: 'editor' } as never })
    extraUsers.push(u.id)
    const req = await createLocalReq({ user: { ...u, collection: 'users' } as never }, payload)
    // 10 accepted runs with no ai_usage row yet (AI_RATE_LIMIT.limit); their jobs skip the check (rateChecked).
    for (let i = 0; i < 10; i++) {
      const r = await payload.create({ collection: 'ai-runs', depth: 0, data: { kind: 'wizardGuide', status: i % 2 ? 'running' : 'queued', input: { topic: `Bekleyen ${i}`, notes: [], mediaIds: [] }, user: u.id } })
      made.push({ collection: 'ai-runs', id: r.id })
    }
    const runs = (await payload.count({ collection: 'ai-runs' })).totalDocs
    expect(await call(req, 'createGuideDraft', { topic: 'Deck' })).toEqual({ hata: AI_MESSAGES['AI.RateLimited']!.message })
    expect((await payload.count({ collection: 'ai-runs' })).totalDocs).toBe(runs)
  })
})

describe('agent updateFields (#308)', () => {
  it('writes a TR draft of the allowed fields; the rest is dropped and the public text stays', async () => {
    const c = await publishedCategory('upd')
    const r = await call(editorReq, 'updateFields', {
      collection: 'categories',
      id: c.id,
      fields: { shortDesc: 'Asistanın kısa açıklaması', body: '## Deck\n\nİroko **dayanıklıdır**.', _status: 'published', priceGuide: { min: 1 }, slug: 'baska' },
    })
    expect(r).toEqual({
      collection: 'categories',
      id: c.id,
      kept: ['shortDesc', 'body'],
      dropped: ['_status', 'priceGuide', 'slug'],
      form: `/admin/collections/categories/${c.id}`,
    })
    const draft = await payload.findByID({ collection: 'categories', id: c.id, locale: tr, draft: true, depth: 0 })
    expect(draft._status).toBe('draft')
    expect(draft.shortDesc).toBe('Asistanın kısa açıklaması')
    expect(draft.slug).toBe(c.slug)
    expect(draft.priceGuide).toMatchObject(price)
    // Markdown became the editor's rich text, not a raw string.
    expect(JSON.stringify(draft.body)).toContain('"type":"heading"')
    const pub = (await payload.find({ collection: 'categories', req: anonReq, overrideAccess: false, locale: tr, depth: 0, where: { id: { equals: c.id } } })).docs[0]
    expect(pub?.shortDesc).toBe('Yayındaki kısa açıklama')
  })

  it('a cover must be an approved photo: a pending one is dropped', async () => {
    const c = await publishedCategory('cover')
    const r = await call(editorReq, 'updateFields', { collection: 'categories', id: c.id, fields: { cover: photos.pending } })
    expect(r).toMatchObject({ kept: [], dropped: ['cover'] })
    const ok = await call(editorReq, 'updateFields', { collection: 'categories', id: c.id, fields: { cover: photos.approved } })
    expect(ok).toMatchObject({ kept: ['cover'], dropped: [] })
    expect((await payload.findByID({ collection: 'categories', id: c.id, locale: tr, draft: true, depth: 0 })).cover).toBe(photos.approved)
  })

  it('a share image (seo.ogImage) must be an approved photo too: a pending one is dropped, an approved one kept', async () => {
    const c = await publishedCategory('og')
    const r = await call(editorReq, 'updateFields', { collection: 'categories', id: c.id, fields: { seo: { title: 'Deck', ogImage: photos.pending } } })
    expect(r).toMatchObject({ kept: ['seo'], dropped: ['seo.ogImage'] })
    let draft = await payload.findByID({ collection: 'categories', id: c.id, locale: tr, draft: true, depth: 0 })
    expect([draft.seo?.title, draft.seo?.ogImage ?? null]).toEqual(['Deck', null])
    const ok = await call(editorReq, 'updateFields', { collection: 'categories', id: c.id, fields: { seo: { ogImage: photos.approved } } })
    expect(ok).toMatchObject({ kept: ['seo'], dropped: [] })
    draft = await payload.findByID({ collection: 'categories', id: c.id, locale: tr, draft: true, depth: 0 })
    expect(draft.seo?.ogImage).toBe(photos.approved)
  })

  it('a Markdown H1 never becomes an h1 node (the page has its own H1); h2/h3 stay headings', async () => {
    const c = await publishedCategory('h1')
    await call(editorReq, 'updateFields', { collection: 'categories', id: c.id, fields: { body: '# Büyük başlık\n\n## Deck\n\n### Bakım\n\nMetin.' } })
    const body = JSON.stringify((await payload.findByID({ collection: 'categories', id: c.id, locale: tr, draft: true, depth: 0 })).body)
    expect(body).not.toContain('"tag":"h1"')
    expect(body).toContain('"tag":"h2"')
    expect(body).toContain('"tag":"h3"')
  })

  it('media, tags and references are refused (cards only), and nothing changes', async () => {
    const tag = await payload.create({ collection: 'tags', locale: tr, data: { name: `Etiket ${stamp}`, axis: 'setting' } as never })
    made.push({ collection: 'tags', id: tag.id })
    const ref = await payload.create({ collection: 'references', locale: tr, data: { name: `Referans ${stamp}` } as never })
    made.push({ collection: 'references', id: ref.id })
    for (const [collection, id, field] of [['media', photos.approved, 'title'], ['tags', tag.id, 'name'], ['references', ref.id, 'name']] as const) {
      expect(UpdateFieldsInput.safeParse({ collection, id, fields: { [field]: 'x' } }).success).toBe(false)
      expect(await call(editorReq, 'updateFields', { collection, id, fields: { [field]: 'Asistan yazdı' } })).toEqual({
        hata: 'Bu kayıt türünü yalnızca onay kartıyla değiştirebilirim.',
      })
    }
    expect((await payload.findByID({ collection: 'media', id: photos.approved, locale: tr, depth: 0 })).title).toBe('Deck a')
    expect((await payload.findByID({ collection: 'tags', id: tag.id, locale: tr, depth: 0 })).name).toBe(`Etiket ${stamp}`)
    expect((await payload.findByID({ collection: 'references', id: ref.id, locale: tr, depth: 0 })).name).toBe(`Referans ${stamp}`)
    expect(await call(editorReq, 'updateFields', { collection: 'users', id: editorId, fields: { role: 'admin' } })).toEqual({ hata: 'Bu kayıt türü asistana kapalı.' })
  })

  it('a missing record or a signed-out request is a Turkish note', async () => {
    expect(await call(editorReq, 'updateFields', { collection: 'guides', id: 987654321, fields: { title: 'x' } })).toEqual({ hata: 'Kayıt bulunamadı.' })
    // #282: projects' update access is a where-policy, so Payload answers a missing id with 403; the note still says missing.
    expect(await call(editorReq, 'updateFields', { collection: 'projects', id: 987654321, fields: { title: 'x' } })).toEqual({ hata: 'Kayıt bulunamadı.' })
    const c = await publishedCategory('anon')
    expect(await call(anonReq, 'updateFields', { collection: 'categories', id: c.id, fields: { shortDesc: 'x' } })).toEqual({ hata: 'Bu işlem için yönetim paneline giriş yapın.' })
  })
})
