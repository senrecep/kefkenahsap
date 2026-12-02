// #300 (decision 76/91): POST /api/tags/quick creates a tag inline (editor too, though Tags is hidden from his menu) and
// POST /api/ai/tag-names suggests its other-language names without writing anything; POST /api/ai/tag-axis (#383) its axis.
import { mkdirSync } from 'fs'
import os from 'os'
import path from 'path'
import { createLocalReq, getPayload, type Endpoint, type Payload } from 'payload'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { hiddenFromEditor } from '@/access'
import { aiTagAxisEndpoint, aiTagNamesEndpoint } from '@/endpoints/ai'
import { tagQuickEndpoint } from '@/endpoints/tagQuick'

let payload: Payload
let editor: Record<string, unknown>
const IMG = path.join(os.tmpdir(), 'kefken-tags-quick', 'photo.webp')
const created: { collection: 'media' | 'users' | 'tags'; id: number }[] = []
// Unique per run: the slug is unique and a crashed earlier run may have left its tags behind.
const run = Date.now().toString(36)

beforeAll(async () => {
  mkdirSync(path.dirname(IMG), { recursive: true })
  await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 140, g: 100, b: 70 } } }).webp().toFile(IMG)
  const { default: config } = await import('@/payload.config')
  payload = await getPayload({ config: await config })
  // On an empty database the first user is made admin (Users.ts): create one first so the editor really is an editor.
  const admin = await payload.create({ collection: 'users', data: { email: `tags-admin-${run}@local.test`, password: `pw-${run}`, name: 'Yönetici', role: 'admin' } })
  created.push({ collection: 'users', id: admin.id })
  const user = await payload.create({ collection: 'users', data: { email: `tags-${run}@local.test`, password: `pw-${run}`, name: 'Etiket', role: 'editor' } })
  created.push({ collection: 'users', id: user.id })
  editor = { ...user, collection: 'users' }
})
afterAll(async () => {
  for (const c of created.reverse()) await payload.delete({ collection: c.collection, id: c.id }).catch(() => {})
})

const call = async (endpoint: Endpoint, user: unknown, body: unknown) => {
  const req = Object.assign(await createLocalReq({ user: user as never }, payload), {
    method: 'POST',
    body: {},
    headers: new Headers({ 'content-type': 'application/json' }),
    text: async () => JSON.stringify(body),
  })
  return endpoint.handler(req as never)
}
const quick = async (body: unknown, user: unknown = editor) => {
  const res = await call(tagQuickEndpoint, user, body)
  const json = await res.json()
  if (json.tag?.id && json.created) created.push({ collection: 'tags', id: json.tag.id })
  return { status: res.status, json }
}
const tagsWithSlug = async (slug: string) => (await payload.find({ collection: 'tags', where: { slug: { equals: slug } }, locale: 'tr', depth: 0 })).docs

describe('POST /api/tags/quick (#300)', () => {
  it('an editor creates a tag though Tags is hidden from his menu; other languages stay empty', async () => {
    expect(hiddenFromEditor({ user: editor })).toBe(true)
    const { status, json } = await quick({ name: `Havuz kenarı ${run}`, axis: 'setting' })
    expect(status).toBe(200)
    expect(json).toMatchObject({ created: true, tag: { axis: 'setting', slug: `havuz-kenari-${run}`, name: `Havuz kenarı ${run}` } })
    const en = await payload.findByID({ collection: 'tags', id: json.tag.id, locale: 'en', fallbackLocale: false, depth: 0 })
    expect(en.name ?? null).toBeNull()
  })

  it('writes the other-language names the user confirmed, in the same request', async () => {
    const { json } = await quick({ name: `Iroko ${run}`, axis: 'wood', names: { en: `Iroko wood ${run}`, de: '' } })
    const en = await payload.findByID({ collection: 'tags', id: json.tag.id, locale: 'en', fallbackLocale: false, depth: 0 })
    const de = await payload.findByID({ collection: 'tags', id: json.tag.id, locale: 'de', fallbackLocale: false, depth: 0 })
    expect([en.name, en.slug, de.name ?? null]).toEqual([`Iroko wood ${run}`, `iroko-wood-${run}`, null])
  })

  it('the same slug is never created twice: case and Turkish letters lead to the existing tag', async () => {
    const first = await quick({ name: `Bahçe köşesi ${run}`, axis: 'setting' })
    const again = await quick({ name: `BAHCE KÖŞESİ ${run}`, axis: 'finish' })
    expect(again).toMatchObject({ status: 200, json: { created: false, tag: { id: first.json.tag.id, axis: 'setting' } } })
    expect(await tagsWithSlug(`bahce-kosesi-${run}`)).toHaveLength(1)
  })

  it('attaches the tag to the photo in the same request, keeping its other tags', async () => {
    const other = await quick({ name: `Teras ${run}`, axis: 'setting' })
    const m = await payload.create({ collection: 'media', locale: 'tr', data: { alt: 'Deck', tags: [other.json.tag.id] }, filePath: IMG, context: { skipAi: true } })
    created.push({ collection: 'media', id: m.id })
    const { json } = await quick({ name: `Doğal ton ${run}`, axis: 'finish', mediaId: m.id })
    const photo = await payload.findByID({ collection: 'media', id: m.id, depth: 0 })
    expect(photo.tags).toEqual([other.json.tag.id, json.tag.id])
    // An existing tag is attached too, once.
    await quick({ name: `DOGAL TON ${run}`, axis: 'finish', mediaId: m.id })
    expect((await payload.findByID({ collection: 'media', id: m.id, depth: 0 })).tags).toEqual([other.json.tag.id, json.tag.id])
  })

  it('a clash in another language rolls the whole creation back: no Turkish tag is left live', async () => {
    await quick({ name: `Kamelya ${run}`, axis: 'type', names: { en: `Gazebo ${run}` } })
    const { status, json } = await quick({ name: `Çardak ${run}`, axis: 'type', names: { en: `Gazebo ${run}` } })
    expect(status).toBe(400)
    expect(json.message).toMatch(/başka bir etiket/)
    expect(await tagsWithSlug(`cardak-${run}`)).toHaveLength(0)
  })

  it('refuses the signed-out (401), a bad body (400) and a missing photo (404) without creating a tag', async () => {
    expect((await quick({ name: `Anonim ${run}`, axis: 'wood' }, null)).status).toBe(401)
    expect((await quick({ name: `Kötü ${run}`, axis: 'renk' })).json.code).toBe('Tag.BadAxis')
    expect((await quick({ name: `Yok ${run}`, axis: 'wood', mediaId: 987_654_321 })).status).toBe(404)
    for (const slug of [`anonim-${run}`, `kotu-${run}`, `yok-${run}`]) expect(await tagsWithSlug(slug)).toHaveLength(0)
  })
})

describe('POST /api/ai/tag-names (#300, decision 91)', () => {
  it('suggests the name in every other language and writes nothing', async () => {
    const before = (await payload.count({ collection: 'tags' })).totalDocs
    const res = await call(aiTagNamesEndpoint, editor, { name: `Havuz kenarı ${run}` })
    expect(res.status).toBe(200)
    expect((await res.json()).names).toEqual({ en: `[EN] Havuz kenarı ${run}`, ru: `[RU] Havuz kenarı ${run}`, de: `[DE] Havuz kenarı ${run}`, ar: `[AR] Havuz kenarı ${run}` })
    expect((await payload.count({ collection: 'tags' })).totalDocs).toBe(before)
  })

  it('refuses an empty name', async () => {
    const res = await call(aiTagNamesEndpoint, editor, { name: ' ' })
    expect([res.status, (await res.json()).code]).toEqual([400, 'Tag.NameRequired'])
  })
})

describe('POST /api/ai/tag-axis (#383, decision 102)', () => {
  it('suggests the axis of a hand-typed name, records the paid call and writes no tag', async () => {
    const before = (await payload.count({ collection: 'tags' })).totalDocs
    const res = await call(aiTagAxisEndpoint, editor, { name: `Iroko ${run}` })
    expect(res.status).toBe(200)
    // Only the axis comes back: the fake's extra `name` is dropped by the schema.
    expect(await res.json()).toEqual({ axis: 'wood', model: 'anthropic/claude-haiku-5.5' })
    expect((await payload.count({ collection: 'tags' })).totalDocs).toBe(before)
    const usage = await payload.find({ collection: 'ai-usage', where: { task: { equals: 'suggestTagAxis' }, docRef: { equals: 'tags:new' } }, sort: '-createdAt', limit: 1, depth: 0 })
    expect(usage.docs[0]).toMatchObject({ ok: true, user: editor.id })
  })

  it('refuses an empty name', async () => {
    const res = await call(aiTagAxisEndpoint, editor, { name: ' ' })
    expect([res.status, (await res.json()).code]).toEqual([400, 'Tag.NameRequired'])
  })

  it('stops with AI.BudgetExceeded when the monthly budget is used up', async () => {
    const { monthlyBudgetUsd } = await payload.findGlobal({ slug: 'aiSettings', depth: 0 })
    await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 0 } })
    try {
      const res = await call(aiTagAxisEndpoint, editor, { name: `Teras ${run}` })
      expect([res.status, (await res.json()).code]).toEqual([403, 'AI.BudgetExceeded'])
    } finally {
      await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd } })
    }
  })
})
