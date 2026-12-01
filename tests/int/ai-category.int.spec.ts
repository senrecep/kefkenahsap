// #302: the category text wizard against the fake model (AI_FAKE_PROVIDER=1). The job keeps its output on the run;
// "Taslağı kaydet" writes a TR draft of the category, field by field: priceGuide and the published text never change.
import { createLocalReq, getPayload, handleEndpoints, type Payload } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { WIZARD_QUEUE } from '@/ai/wizard/runs'
import { aiRunSaveEndpoint, aiRunStartEndpoint } from '@/endpoints/aiRuns'
import { routing } from '@/i18n/routing'
import config from '@/payload.config'

const stamp = Date.now()
const tr = routing.defaultLocale
const en = routing.locales.find((l) => l !== tr)!
let payload: Payload
type U = { id: number; collection: 'users'; role: 'admin' | 'editor'; email: string }
let admin: U
let editor: U
let other: U
const runIds: number[] = []
const categoryIds: number[] = []
const PASSWORD = `P-${stamp}-cat`
const price = { min: 1500, max: 2500, unit: 'm2', currency: 'TRY', note: 'Malzemeye göre değişir.' }

const user = async (role: U['role'], tag: string): Promise<U> => {
  const u = await payload.create({ collection: 'users', data: { email: `ai-cat-${tag}-${stamp}@test.local`, password: PASSWORD, name: tag, role } })
  return { ...(u as never as U), collection: 'users' }
}
const reqAs = async (u: U, extra: Record<string, unknown>) => Object.assign(await createLocalReq({ user: u as never }, payload), extra)
const json = { 'content-type': 'application/json' }
const start = async (u: U, body: Record<string, unknown>) =>
  aiRunStartEndpoint.handler((await reqAs(u, { method: 'POST', headers: new Headers(json), data: body })) as never)
const save = async (u: U, id: number, body: Record<string, unknown> = {}) =>
  aiRunSaveEndpoint.handler((await reqAs(u, { method: 'POST', headers: new Headers(json), routeParams: { id: String(id) }, data: body })) as never)

const newCategory = async (tag: string) => {
  const c = await payload.create({
    collection: 'categories',
    locale: tr,
    data: { name: `Deck ${tag} ${stamp}`, slug: `deck-${tag}-${stamp}`, shortDesc: 'Eski kısa açıklama', priceGuide: price, _status: 'published' } as never,
  })
  categoryIds.push(c.id)
  return c
}
const readyRun = async (categoryId: number, notes = 'İroko ve çam kullanıyoruz') => {
  const res = await start(editor, { kind: 'draftCategory', categoryId, notes, _status: 'published' })
  expect(res.status).toBe(202)
  const { id } = (await res.json()) as { id: number }
  runIds.push(id)
  await payload.jobs.run({ queue: WIZARD_QUEUE, limit: 10 })
  return id
}
const publicCategory = async (id: number, locale: string) =>
  (await payload.find({ collection: 'categories', locale: locale as 'tr', fallbackLocale: false, draft: false, overrideAccess: false, depth: 0, where: { id: { equals: id } } })).docs[0]

beforeAll(async () => {
  payload = await getPayload({ config: await config })
  // Admin first: on an empty DB the first account becomes an admin whatever its role says.
  admin = await user('admin', 'admin')
  editor = await user('editor', 'editor')
  other = await user('editor', 'other')
  await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 1000 } })
})

afterAll(async () => {
  await payload.delete({ collection: 'ai-usage', where: { docRef: { in: runIds.map((id) => `ai-runs:${id}`) } } }).catch(() => {})
  await payload.delete({ collection: 'ai-runs', where: { id: { in: runIds } } }).catch(() => {})
  await payload.delete({ collection: 'categories', where: { id: { in: categoryIds } } }).catch(() => {})
  await payload.delete({ collection: 'users', where: { id: { in: [admin.id, editor.id, other.id] } } })
  await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 10 } })
})

describe('category text wizard (#302)', () => {
  it('the job keeps a clean draft on the run and leaves the category untouched until it is saved', async () => {
    const c = await newCategory('job')
    const id = await readyRun(c.id)
    const run = await payload.findByID({ collection: 'ai-runs', id, depth: 0 })
    expect([run.status, run.resultRef ?? null]).toEqual(['ready', null])
    expect((run.input as { topic: string }).topic).toBe(c.name)
    const out = run.output as { shortDesc: string; body: unknown; faq: { q: string; a: string }[] }
    expect(out.shortDesc).toBe(`Taslak: ${c.name}`)
    expect(out.faq).toEqual([{ q: `${c.name} nasıl yapılır?`, a: 'İroko ve çam kullanıyoruz' }])
    // The table row and the image the model wrote are gone; nothing the schema does not know got through.
    expect(JSON.stringify(out.body)).not.toMatch(/999999|100 TL|"upload"|"table"/)
    expect(Object.keys(out).sort()).toEqual(['body', 'faq', 'shortDesc'])

    const draft = await payload.findByID({ collection: 'categories', id: c.id, locale: tr, draft: true, depth: 0 })
    expect(draft.shortDesc).toBe('Eski kısa açıklama')
  })

  it('"Taslağı kaydet" writes a TR draft: priceGuide and the public text stay as they were', async () => {
    const c = await newCategory('save')
    const id = await readyRun(c.id)

    const res = await save(editor, id, { _status: 'published', priceGuide: { min: 1 } })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ collection: 'categories', id: c.id })

    const draft = await payload.findByID({ collection: 'categories', id: c.id, locale: tr, draft: true, depth: 0 })
    expect(draft._status).toBe('draft')
    expect(draft.shortDesc).toBe(`Taslak: ${c.name}`)
    expect(draft.faq?.map(({ q, a }) => ({ q, a }))).toEqual([{ q: `${c.name} nasıl yapılır?`, a: 'İroko ve çam kullanıyoruz' }])
    expect(draft.priceGuide).toMatchObject(price)

    const pub = await publicCategory(c.id, tr)
    expect(pub?.shortDesc).toBe('Eski kısa açıklama')
    expect(pub?.priceGuide).toMatchObject(price)
    expect((await payload.findByID({ collection: 'ai-runs', id, depth: 0 })).resultRef).toBe(`categories:${c.id}`)
  })

  it("another editor cannot save someone's run; a run that is not ready cannot be saved", async () => {
    const c = await newCategory('own')
    const id = await readyRun(c.id)
    expect((await save(other, id)).status).toBe(403)
    expect((await save(admin, id)).status).toBe(200)
    // A stale tab cannot overwrite edits made after the first save.
    const again = await save(editor, id)
    expect(again.status).toBe(409)
    expect(((await again.json()) as { error: string }).error).toBe('Bu metin zaten taslak olarak kaydedildi.')
    // One save endpoint for every kind (#297/#301): a guide run takes the guide path, never the category one. This one has
    // no guide draft (resultRef), so it is refused as not ready and no category is written.
    const guide = await payload.create({ collection: 'ai-runs', depth: 0, data: { kind: 'wizardGuide', status: 'ready', input: { topic: 'x', notes: [], mediaIds: [] }, output: {}, user: editor.id } })
    runIds.push(guide.id)
    const before = await payload.findByID({ collection: 'categories', id: c.id, locale: tr, draft: true, depth: 0 })
    const g = await save(editor, guide.id)
    expect([g.status, ((await g.json()) as { code: string }).code]).toEqual([409, 'Run.NotReady'])
    expect((await payload.findByID({ collection: 'categories', id: c.id, locale: tr, draft: true, depth: 0 })).updatedAt).toBe(before.updatedAt)
    const busy = await payload.create({ collection: 'ai-runs', depth: 0, data: { kind: 'draftCategory', status: 'running', input: { categoryId: c.id, notes: [], topic: 'x' }, user: editor.id } })
    runIds.push(busy.id)
    const r = await save(editor, busy.id)
    expect(r.status).toBe(409)
    expect(((await r.json()) as { error: string }).error).toBe('Metin hâlâ hazırlanıyor ya da hazırlanamadı. Hazır olunca kaydedebilirsiniz.')
  })

  it('refuses a start without a category or with one that does not exist', async () => {
    const res = await start(editor, { kind: 'draftCategory' })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error).toBe('Bir kategori seçin.')
    const gone = await start(editor, { kind: 'draftCategory', categoryId: 987654321 })
    expect(gone.status).toBe(400)
  })

  it('publishing from the edit screen after saving keeps a pending EN AI draft off the public site', async () => {
    const c = await newCategory('en')
    await payload.update({ collection: 'categories', id: c.id, locale: en, draft: true, data: { name: `[${en}] AI ${stamp}` } })
    const id = await readyRun(c.id)
    expect((await save(editor, id)).status).toBe(200)

    // The edit screen submits the draft form to PATCH ?locale=tr&publishSpecificLocale=tr (LocalePublishButton).
    const draft = await payload.findByID({ collection: 'categories', id: c.id, locale: tr, draft: true, depth: 0 })
    const { token } = await payload.login({ collection: 'users', data: { email: editor.email, password: PASSWORD } })
    const res = await handleEndpoints({
      config: await config,
      request: new Request(`http://localhost/api/categories/${c.id}?depth=0&locale=${tr}&publishSpecificLocale=${tr}`, {
        method: 'PATCH',
        headers: { Authorization: `JWT ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: draft.name, shortDesc: draft.shortDesc, body: draft.body, faq: draft.faq, _status: 'published' }),
      }),
    })
    expect(res.status, await res.text()).toBe(200)

    expect((await publicCategory(c.id, tr))?.shortDesc).toBe(`Taslak: ${c.name}`)
    expect((await publicCategory(c.id, en))?.name ?? null).toBeNull()
    expect((await publicCategory(c.id, tr))?.priceGuide).toMatchObject(price)
  })
})
