// #303 (decision 80): a TR save queues translateDoc, which writes the other locales as DRAFT versions only (fake model).
// Hand-edited locales are kept, an unchanged TR text costs nothing, the job's own writes never queue another job, the
// Homepage is never written, and "Çevirisi bekleyenler" counts what the admin still has to publish.
import { commitTransaction, createLocalReq, getPayload, initTransaction, type Payload } from 'payload'
import { Result } from 'tsentials/result'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { fakeCalls } from '@/ai/fake'
import { queueTagBackfill } from '@/ai/translate/backfillTags'
import { autoTranslateTargets, syncDocLocales } from '@/ai/translate/doc'
import { pendingTranslations } from '@/ai/translate/pending'
import { routing } from '@/i18n/routing'
import { findOrCreateTag } from '@/lib/media/tagQuick'

let payload: Payload
const stamp = Date.now()
const tr = routing.defaultLocale
const en = routing.locales.find((l) => l !== tr)!
// Decision 91: only languages the site already serves are drafted. The fixture publishes one service in TR + EN, so
// with a clean test DB EN is the only target; a locale no published service is live in is never written.
let targets: string[] = [en]
let inactive: string[] = []
const tag = (l: string, t: string) => `[${l.toUpperCase()}] ${t}`
const cleanup: { collection: 'guides' | 'regions' | 'categories' | 'tags' | 'users' | 'ai-usage'; id: number }[] = []

beforeAll(async () => {
  const { default: config } = await import('@/payload.config')
  payload = await getPayload({ config: await config })
  await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 1000, translate: [], glossary: [], enabled: true } })
  const skip = { skipTranslate: true }
  const c = await payload.create({ collection: 'categories', locale: tr, context: skip, data: { name: `Deck ${stamp}`, slug: `deck-${stamp}`, _status: 'published' } })
  await payload.update({ collection: 'categories', id: c.id, locale: en, context: skip, data: { name: `Decking ${stamp}`, slug: `decking-${stamp}`, _status: 'published' } })
  cleanup.push({ collection: 'categories', id: c.id })
  // Locales some other leftover published service makes live are targets too; the rest must stay untouched.
  const { docs } = await payload.find({ collection: 'categories', locale: 'all', where: { _status: { equals: 'published' } }, pagination: false, depth: 0 })
  const live = (l: string) => docs.some((d) => (d.slug as unknown as Record<string, string>)?.[l] && (d.name as unknown as Record<string, string>)?.[l])
  targets = routing.locales.filter((l) => l !== tr && live(l))
  inactive = routing.locales.filter((l) => l !== tr && !live(l))
})
afterAll(async () => {
  const usage = await payload.find({ collection: 'ai-usage', where: { or: [{ docRef: { contains: 'guides:' } }, { docRef: { contains: 'tags:' } }] }, pagination: false, depth: 0 })
  for (const c of [...cleanup.reverse(), ...usage.docs.map((d) => ({ collection: 'ai-usage' as const, id: d.id }))])
    await payload.delete({ collection: c.collection, id: c.id }).catch(() => {})
  await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 10 } })
})

/** Unfinished translateDoc jobs of one document. */
async function openJobs(collection: string, id: number | string) {
  const { docs } = await payload.find({ collection: 'payload-jobs', where: { taskSlug: { equals: 'translateDoc' } }, sort: '-createdAt', limit: 500, depth: 0 })
  return docs.filter((j) => {
    const input = j.input as { collection?: string; id?: string }
    return !j.completedAt && input.collection === collection && input.id === String(id)
  })
}
async function runQueued(collection: string, id: number) {
  const jobs = await openJobs(collection, id)
  expect(jobs).toHaveLength(1)
  await payload.jobs.runByID({ id: jobs[0]!.id })
}
const read = (id: number, locale: string, draft: boolean) =>
  payload.findByID({ collection: 'guides', id, locale: locale as 'tr', fallbackLocale: false, draft, depth: 0 })

const lex = (t: string) => ({
  root: { type: 'root', format: '', indent: 0, version: 1, direction: null, children: [
    { type: 'paragraph', format: '', indent: 0, version: 1, direction: null, textFormat: 0, children: [{ mode: 'normal', text: t, type: 'text', style: '', detail: 0, format: 0, version: 1 }] },
  ] },
})
const bodyText = (v: unknown) => JSON.stringify(v).match(/"text":"([^"]*)"/)?.[1]

async function newGuide(extra: Record<string, unknown> = {}) {
  const g = await payload.create({
    collection: 'guides',
    locale: tr,
    data: { title: `Deck bakımı ${stamp}-${cleanup.length}`, excerpt: 'Yılda bir yağlayın.', body: lex('Emprenyeli çam yağlanır.') as never, faq: [{ q: 'Ne sıklıkla?', a: 'Yılda bir.' }], _status: 'published', ...extra },
  })
  cleanup.push({ collection: 'guides', id: g.id })
  return g
}

describe('translateDoc (#303)', () => {
  it('a TR save writes every served locale as a draft; the public read of those locales does not change', async () => {
    const g = await newGuide()
    await runQueued('guides', g.id)

    expect(targets).toContain(en)
    expect(inactive.length).toBeGreaterThan(0)
    // Decision 91: the job targets exactly the served non-default locales, never a merely configured one.
    expect(await autoTranslateTargets(payload)).toEqual(targets)
    for (const l of inactive) expect((await read(g.id, l, true)).title ?? null).toBeNull()

    for (const l of targets) {
      const draft = await read(g.id, l, true)
      expect(draft._status).toBe('draft')
      expect(draft.title).toBe(tag(l, g.title))
      expect(draft.excerpt).toBe(tag(l, 'Yılda bir yağlayın.'))
      expect(draft.faq?.map(({ q, a }) => [q, a])).toEqual([[tag(l, 'Ne sıklıkla?'), tag(l, 'Yılda bir.')]])
      expect(bodyText(draft.body)).toBe(tag(l, 'Emprenyeli çam yağlanır.'))
    }
    const pub = await payload.find({ collection: 'guides', locale: en, fallbackLocale: false, draft: false, overrideAccess: false, depth: 0, where: { id: { equals: g.id } } })
    expect(pub.docs[0]?.title ?? null).toBeNull()
    expect((await read(g.id, tr, false)).title).toBe(g.title)
  })

  it("the job's own writes never queue another job (context.skipTranslate)", async () => {
    const g = await newGuide()
    await runQueued('guides', g.id)
    expect(await openJobs('guides', g.id)).toHaveLength(0)
    // A TR write that carries the flag (the job's failure path, scripts) queues nothing either.
    await payload.update({ collection: 'guides', id: g.id, locale: tr, draft: true, data: { excerpt: 'Job yazdı.' }, context: { skipTranslate: true } })
    expect(await openJobs('guides', g.id)).toHaveLength(0)
  })

  it('saves outside TR, saves that change no translated field and AI-off saves queue nothing', async () => {
    const g = await newGuide()
    await runQueued('guides', g.id)
    await payload.update({ collection: 'guides', id: g.id, locale: en, draft: true, data: { title: `Deck care by hand ${stamp}` } })
    await payload.update({ collection: 'guides', id: g.id, locale: tr, draft: true, data: { showAuthor: true } })
    expect(await openJobs('guides', g.id)).toHaveLength(0)

    await payload.updateGlobal({ slug: 'aiSettings', data: { enabled: false } })
    await payload.update({ collection: 'guides', id: g.id, locale: tr, draft: true, data: { excerpt: 'AI kapalıyken.' } })
    await payload.updateGlobal({ slug: 'aiSettings', data: { enabled: true } })
    expect(await openJobs('guides', g.id)).toHaveLength(0)
  })

  it('a hand-edited locale is never overwritten; AI fields (Lexical body and FAQ rows too) follow the next TR edit', async () => {
    const g = await newGuide()
    await runQueued('guides', g.id)
    await payload.update({ collection: 'guides', id: g.id, locale: en, draft: true, data: { title: `Deck care by hand ${stamp}` } })

    await payload.update({ collection: 'guides', id: g.id, locale: tr, draft: true, data: { title: `Yeni başlık ${stamp}`, body: lex('İroko yağlanmaz.') as never, faq: [{ q: 'Ne zaman?', a: 'İlkbaharda.' }] } })
    await runQueued('guides', g.id)

    const doc = await read(g.id, en, true)
    expect(doc.title).toBe(`Deck care by hand ${stamp}`)
    expect(doc.excerpt).toBe(tag(en, 'Yılda bir yağlayın.'))
    expect(doc.faq?.map(({ q, a }) => [q, a])).toEqual([[tag(en, 'Ne zaman?'), tag(en, 'İlkbaharda.')]])
    expect(bodyText(doc.body)).toBe(tag(en, 'İroko yağlanmaz.'))
    for (const l of targets.slice(1)) expect((await read(g.id, l, true)).title).toBe(tag(l, `Yeni başlık ${stamp}`))
  })

  it('an unchanged TR text never reaches the model (provenance hash)', async () => {
    const g = await newGuide()
    await runQueued('guides', g.id)
    const calls = fakeCalls.length
    const r = await syncDocLocales({ payload, req: await createLocalReq({}, payload), collection: 'guides', id: g.id })
    expect(Result.isSuccess(r) && r.value.locales).toEqual([])
    expect(fakeCalls.length).toBe(calls)
  })

  it('a stale admin form (resubmitting the hidden i18nSync it loaded) does not wipe the provenance', async () => {
    const g = await newGuide()
    await runQueued('guides', g.id)
    await payload.update({ collection: 'guides', id: g.id, locale: tr, draft: true, data: { excerpt: 'Yeni giriş.', i18nSync: null } as never })
    await runQueued('guides', g.id)
    expect((await read(g.id, en, true)).excerpt).toBe(tag(en, 'Yeni giriş.'))
  })
})

describe('regions are never auto-translated (decision 103, #379)', () => {
  it('a TR region save (create, then a name + body change) queues no translateDoc job, and the job refuses a region', async () => {
    const r = await payload.create({ collection: 'regions', locale: tr, data: { name: `Sarıyer ${stamp}`, body: lex('Elle yazılan bölge metni.') as never } })
    cleanup.push({ collection: 'regions', id: r.id })
    await payload.update({ collection: 'regions', id: r.id, locale: tr, data: { name: `Sarıyer kıyısı ${stamp}`, body: lex('Değişen metin.') as never } })
    const { docs } = await payload.find({ collection: 'payload-jobs', where: { taskSlug: { equals: 'translateDoc' } }, limit: 1000, depth: 0 })
    expect(docs.filter((j) => (j.input as { collection?: string; id?: string }).collection === 'regions' && (j.input as { id?: string }).id === String(r.id))).toEqual([])
    const res = await syncDocLocales({ payload, req: await createLocalReq({}, payload), collection: 'regions', id: r.id })
    expect(Result.isFailure(res) && res.errors[0]?.code).toBe('Translate.NotTranslatable')
  })
})

describe('tags are auto-translated (decision 102, #382)', () => {
  // The real hand path: the panel's "+ Oluştur" and the agent card both create through findOrCreateTag as staff.
  const staffReq = async () => {
    const admin = await payload.create({ collection: 'users', data: { email: `at-tags-${stamp}-${cleanup.length}@local.test`, password: `pw-${stamp}`, name: 'Yönetici', role: 'admin' } })
    cleanup.push({ collection: 'users', id: admin.id })
    return createLocalReq({ user: { ...admin, collection: 'users' } as never }, payload)
  }
  const newTag = async (name: string, names: Record<string, string> = {}) => {
    const { tag } = await findOrCreateTag(await staffReq(), { name, axis: 'setting', names })
    cleanup.push({ collection: 'tags', id: tag.id })
    return tag
  }
  const readTag = (id: number, locale: string) => payload.findByID({ collection: 'tags', id, locale: locale as 'tr', fallbackLocale: false, depth: 0 })

  it('a new Turkish tag gets its name and slug in every served locale, so the /en gallery can show it', async () => {
    const t = await newTag(`Havuz başı ${stamp}`)
    await runQueued('tags', t.id)
    for (const l of targets) {
      const doc = await readTag(t.id, l)
      expect(doc.name).toBe(tag(l, `Havuz başı ${stamp}`))
      expect(doc.slug).toBeTruthy()
    }
    for (const l of inactive) expect((await readTag(t.id, l)).name ?? null).toBeNull()
    // Tags have no drafts: the public EN read is where the gallery finds it.
    const pub = await payload.find({ collection: 'tags', locale: en, fallbackLocale: false, overrideAccess: false, depth: 0, where: { id: { equals: t.id } } })
    expect(pub.docs[0]?.name).toBe(tag(en, `Havuz başı ${stamp}`))
  })

  it('a name the user confirmed on the creation card is never overwritten', async () => {
    const t = await newTag(`Bahçe köşesi ${stamp}`, { [en]: `Garden nook ${stamp}` })
    await runQueued('tags', t.id)
    expect((await readTag(t.id, en)).name).toBe(`Garden nook ${stamp}`)
  })

  it('an AI name another tag already has in that language is not written (no second "Poolside"); the locale is marked behind', async () => {
    const other = await newTag(`Kenar taşı ${stamp}`, { [en]: tag(en, `Havuz kenarı ${stamp}`) })
    const t = await newTag(`Havuz kenarı ${stamp}`)
    await runQueued('tags', t.id)
    expect((await readTag(t.id, en)).name ?? null).toBeNull()
    expect(((await readTag(t.id, tr)).i18nSync as { stale?: Record<string, string> } | null)?.stale?.[en]).toBe('failed')
    expect((await readTag(other.id, en)).name).toBe(tag(en, `Havuz kenarı ${stamp}`))
  })

  it('a tag created in a transaction is translated once committed, even if the job first ran before the commit', async () => {
    const req = await staffReq()
    await initTransaction(req)
    const { tag: t } = await findOrCreateTag(req, { name: `Pergola altı ${stamp}`, axis: 'setting', names: {} })
    cleanup.push({ collection: 'tags', id: t.id })
    const [job] = await openJobs('tags', t.id)
    await payload.jobs.runByID({ id: job!.id })
    await commitTransaction(req)
    expect(await openJobs('tags', t.id)).toHaveLength(1)
    await payload.jobs.runByID({ id: job!.id })
    expect((await readTag(t.id, en)).name).toBe(tag(en, `Pergola altı ${stamp}`))
  })

  it('over budget the tag is still created in Turkish; the job only reports the refusal', async () => {
    await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 0 } })
    try {
      const t = await newTag(`Teras ucu ${stamp}`)
      expect((await readTag(t.id, tr)).name).toBe(`Teras ucu ${stamp}`)
      const calls = fakeCalls.length
      await runQueued('tags', t.id)
      expect(fakeCalls.length).toBe(calls)
      expect((await readTag(t.id, en)).name ?? null).toBeNull()
      const after = await readTag(t.id, tr)
      expect(after.name).toBe(`Teras ucu ${stamp}`)
      // The refusal is recorded (the job's failure path writes the TR provenance): EN is marked behind, not dropped.
      for (const l of targets) expect((after.i18nSync as { stale?: Record<string, string> } | null)?.stale?.[l]).toBe('failed')
    } finally {
      await payload.updateGlobal({ slug: 'aiSettings', data: { monthlyBudgetUsd: 1000 } })
    }
  })

  it('the one-time backfill queues a job only for a tag missing a served-locale name; hand-written and translated names stay (owner, 2026-12-03)', async () => {
    // Tags made before decision 102: Turkish only, no job ever queued (skipTranslate stands in for the old code path).
    const skip = { skipTranslate: true }
    const make = async (name: string) => {
      const t = await payload.create({ collection: 'tags', locale: tr, context: skip, data: { name, axis: 'setting' } })
      cleanup.push({ collection: 'tags', id: t.id })
      return t
    }
    const old = await make(`Çardak önü ${stamp}`)
    const hand = await make(`Bank yanı ${stamp}`)
    for (const l of targets) await payload.update({ collection: 'tags', id: hand.id, locale: l as 'tr', context: skip, data: { name: `Bench side ${l} ${stamp}` } })
    const done = await newTag(`Çit dibi ${stamp}`)
    await runQueued('tags', done.id)
    const doneEn = (await readTag(done.id, en)).name
    const trashed = await make(`Saksı arası ${stamp}`)
    await payload.update({ collection: 'tags', id: trashed.id, data: { deletedAt: new Date().toISOString() } })

    const dry = await queueTagBackfill(payload, { dryRun: true })
    expect(dry.ok && dry.value.queued).toContain(old.id)
    expect(await openJobs('tags', old.id)).toHaveLength(0)

    const r = await queueTagBackfill(payload, { dryRun: false })
    if (!r.ok) throw new Error(r.errors[0]!.code)
    // Leftover TR-only tags of other runs are queued too; their jobs are dropped so no other test runs them.
    const foreign = r.value.queued.filter((id) => id !== old.id)
    for (const id of foreign) for (const j of await openJobs('tags', id)) await payload.delete({ collection: 'payload-jobs', id: j.id })
    expect(r.value.queued).toContain(old.id)
    for (const id of [hand.id, done.id, trashed.id]) expect(r.value.queued).not.toContain(id)
    // A re-run before the job ran queues nothing twice (dry: a real run would re-queue the foreign tags just dropped).
    const again = await queueTagBackfill(payload, { dryRun: true })
    expect(again.ok && again.value.queued).not.toContain(old.id)
    for (const id of foreign) expect(await openJobs('tags', id)).toHaveLength(0)

    await runQueued('tags', old.id)
    for (const l of targets) expect((await readTag(old.id, l)).name).toBe(tag(l, `Çardak önü ${stamp}`))
    for (const l of targets) expect((await readTag(hand.id, l)).name).toBe(`Bench side ${l} ${stamp}`)
    expect((await readTag(done.id, en)).name).toBe(doneEn)
    const after = await queueTagBackfill(payload, { dryRun: true })
    expect(after.ok && after.value.queued).not.toContain(old.id)
  })

  it('the backfill refuses while AI is switched off in the panel', async () => {
    await payload.updateGlobal({ slug: 'aiSettings', data: { enabled: false } })
    try {
      const r = await queueTagBackfill(payload, { dryRun: true })
      expect(!r.ok && r.errors[0]!.code).toBe('Translate.AiOff')
    } finally {
      await payload.updateGlobal({ slug: 'aiSettings', data: { enabled: true } })
    }
  })
})

describe('the Homepage is never auto-translated', () => {
  it('a translateDoc job aimed at it refuses without writing (the Homepage has no translate hook)', async () => {
    const before = await payload.findGlobal({ slug: 'homepage', locale: 'all', draft: true, depth: 0 })
    const r = await syncDocLocales({ payload, req: await createLocalReq({}, payload), collection: 'homepage', id: 1 })
    expect(Result.isFailure(r) && r.errors[0]?.code).toBe('Translate.NotTranslatable')
    const job = await payload.jobs.queue({ task: 'translateDoc', input: { collection: 'homepage', id: '1' } })
    await payload.jobs.runByID({ id: job.id })
    expect(await payload.findGlobal({ slug: 'homepage', locale: 'all', draft: true, depth: 0 })).toEqual(before)
  })
})

describe('Çevirisi bekleyenler (#303)', () => {
  it('lists each document with the locales the AI drafted and nobody published yet', async () => {
    const g = await newGuide()
    await runQueued('guides', g.id)
    const mine = async () => {
      const r = await pendingTranslations(payload)
      expect(r.ok).toBe(true)
      return r.ok ? r.value.filter((p) => p.collection === 'guides' && p.id === g.id) : []
    }
    expect(await mine()).toEqual([{ collection: 'guides', id: g.id, title: g.title, locales: targets }])

    // The admin publishes EN as it is: EN no longer waits, the others still do.
    await payload.update({ collection: 'guides', id: g.id, locale: en, publishSpecificLocale: en, data: { _status: 'published' } })
    expect((await mine())[0]?.locales ?? []).toEqual(targets.filter((l) => l !== en))
  })
})
