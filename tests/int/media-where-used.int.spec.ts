// #278 (decisions 70, 91): where a photo is used (drafts included), the homepage hero photo cannot go to the trash
// (published or latest draft; slides can), and the safe hero swap: stops on a pending homepage draft, otherwise writes
// only image/mobileImage, publishes and mails the owner.
import { createLocalReq, getPayload, handleEndpoints, type Payload } from 'payload'
import sharp from 'sharp'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import { mediaReplaceHeroEndpoint, mediaWhereUsedEndpoint } from '@/endpoints/mediaWhereUsed'
import { routing } from '@/i18n/routing'
import config from '@/payload.config'

let payload: Payload
let send: MockInstance
const stamp = Date.now()
const tr = routing.defaultLocale
const other = routing.locales.find((l) => l !== tr)!
const env = { ...process.env }
const mediaIds: number[] = []
const userIds: number[] = []
const docs: { collection: 'projects' | 'categories' | 'guides' | 'pages' | 'regions' | 'references'; id: number }[] = []
const tokens: Record<'admin' | 'editor', string> = { admin: '', editor: '' }
let beforeMain: Record<string, unknown> | undefined
let beforeLatest: { version: Record<string, unknown>; createdAt: string } | undefined
let beforeSettings: Record<string, unknown> | undefined

const rest = async (who: 'admin' | 'editor' | 'anon', method: string, url: string, body?: unknown) => {
  const res = await handleEndpoints({
    config,
    request: new Request(`http://localhost:3000/api${url}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      headers: { 'Content-Type': 'application/json', ...(who === 'anon' ? {} : { Authorization: `JWT ${tokens[who]}` }) },
    }),
  })
  return { status: res.status, json: (await res.json()) as Record<string, unknown> }
}

let n = 0
async function photo() {
  const k = `int-used-${stamp}-${++n}`
  const data = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 90, g: 80, b: 60 } } }).webp().toBuffer()
  const doc = await payload.create({
    collection: 'media',
    locale: tr,
    data: { seoFilename: k, title: `Kullanım ${k}`, alt: `Ahşap deck ${k}`, status: 'approved' } as never,
    file: { data, mimetype: 'image/webp', name: `${k}.webp`, size: data.length },
    context: { skipAi: true },
  })
  mediaIds.push(doc.id)
  return doc.id
}
const uploadNode = (id: number) => ({ type: 'upload', relationTo: 'media', value: id, fields: null, format: '', version: 3 })
const richText = (id: number) => ({ root: { type: 'root', format: '', indent: 0, version: 1, direction: null, children: [uploadNode(id)] } })

// Every hero field is sent: Payload keeps an omitted one from the block at the same position.
const EMPTY_HERO = { mobileImage: null, slides: [] }
/** Writes the homepage (published, every language published together) with one hero block and a FAQ block. */
async function publishHome(hero: Record<string, unknown>) {
  await payload.updateGlobal({ slug: 'homepage', locale: tr, data: { _status: 'published', layout: [{ blockType: 'hero', heading: `Hero ${stamp}`, ...EMPTY_HERO, ...hero }, { blockType: 'faq', heading: `SSS ${stamp}` }] } as never })
  const home = await payload.findGlobal({ slug: 'homepage', locale: tr, draft: false, depth: 0 })
  const layout = (home.layout ?? []).map((b) => (b.blockType === 'hero' ? { ...b, heading: `[${other}] Hero ${stamp}` } : b))
  await payload.updateGlobal({ slug: 'homepage', locale: other, data: { _status: 'published', layout } as never })
}
const homeDraft = (hero: Record<string, unknown>) =>
  payload.updateGlobal({ slug: 'homepage', locale: tr, draft: true, data: { layout: [{ blockType: 'hero', heading: `Taslak ${stamp}`, ...EMPTY_HERO, ...hero }] } as never })
const trash = (who: 'admin' | 'editor', id: number) => rest(who, 'PATCH', `/media/${id}`, { deletedAt: new Date().toISOString() })

beforeAll(async () => {
  payload = await getPayload({ config: await config })
  process.env.RESEND_API_KEY ||= 're_test'
  process.env.PUBLISH_NOTIFY_EMAIL = 'owner-hero@test.local'
  // Shared dev DB: the homepage and site settings as they were (same restore as home-access.int.spec.ts).
  beforeMain = (await payload.findGlobal({ slug: 'homepage', draft: false, depth: 0, locale: 'all' })) as never
  beforeLatest = (await payload.findGlobalVersions({ slug: 'homepage', where: { latest: { equals: true } }, limit: 1, depth: 0, locale: 'all' })).docs[0] as never
  beforeSettings = (await payload.findGlobal({ slug: 'siteSettings', depth: 0, locale: 'all' })) as never
  for (const role of ['admin', 'editor'] as const) {
    const email = `used-${role}-${stamp}@example.test`
    const password = `P-${stamp}-${role}`
    userIds.push((await payload.create({ collection: 'users', data: { email, password, role } as never })).id)
    tokens[role] = (await payload.login({ collection: 'users', data: { email, password } })).token!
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
  if (beforeSettings) await payload.db.updateGlobal({ slug: 'siteSettings', data: beforeSettings })
  for (const d of docs.reverse()) await payload.delete({ collection: d.collection, id: d.id }).catch(() => {})
  for (const id of mediaIds) await payload.delete({ collection: 'media', id, trash: true }).catch(() => {})
  for (const id of userIds) await payload.delete({ collection: 'users', id }).catch(() => {})
})

describe('GET /api/media/:id/where-used', () => {
  it('lists every field kind with the right field, a draft-only use included', async () => {
    const m = await photo()
    const spare = await photo()
    const cat = await payload.create({ collection: 'categories', locale: tr, data: { name: `Kat ${stamp}`, _status: 'published', cover: m, seo: { ogImage: m } } as never })
    docs.push({ collection: 'categories', id: cat.id })
    await payload.update({ collection: 'media', id: m, data: { category: cat.id } as never, context: { skipAi: true } })
    const proj = await payload.create({ collection: 'projects', locale: tr, data: { title: `Proje ${stamp}`, _status: 'published', cover: spare } as never })
    docs.push({ collection: 'projects', id: proj.id })
    // Only in the latest draft: the published project has no gallery.
    await payload.update({ collection: 'projects', id: proj.id, locale: tr, draft: true, data: { gallery: [spare, m] } as never })
    const guide = await payload.create({ collection: 'guides', locale: tr, data: { title: `Yazı ${stamp}`, _status: 'published', cover: m, body: richText(m) } as never })
    docs.push({ collection: 'guides', id: guide.id })
    const page = await payload.create({ collection: 'pages', locale: tr, data: { title: `Sayfa ${stamp}`, _status: 'published', body: richText(m) } as never })
    docs.push({ collection: 'pages', id: page.id })
    const region = await payload.create({ collection: 'regions', locale: tr, data: { name: `Bölge ${stamp}`, _status: 'draft', body: richText(m) } as never })
    docs.push({ collection: 'regions', id: region.id })
    const ref = await payload.create({ collection: 'references', locale: tr, data: { name: `Referans ${stamp}`, logo: m } as never })
    docs.push({ collection: 'references', id: ref.id })
    await publishHome({ image: m, mobileImage: m, slides: [m] })
    await payload.updateGlobal({ slug: 'siteSettings', data: { defaultOgImage: m } as never })

    const res = await rest('editor', 'GET', `/media/${m}/where-used`)
    expect(res.status).toBe(200)
    // #286: the Sil dialog asks for a new hero first (same rule as the trash guard).
    expect(res.json.hero).toBe(true)
    const rows = (res.json.uses as { collection: string; id: unknown; title: string; field: string }[]).map((u) => `${u.collection}:${u.id}:${u.field}:${u.title}`)
    expect(rows.sort()).toEqual(
      [
        `categories:${cat.id}:cover:Kat ${stamp}`,
        `categories:${cat.id}:seo.ogImage:Kat ${stamp}`,
        `categories:${cat.id}:media.category:Kat ${stamp}`,
        `projects:${proj.id}:gallery:Proje ${stamp}`,
        `guides:${guide.id}:cover:Yazı ${stamp}`,
        `guides:${guide.id}:body:Yazı ${stamp}`,
        `pages:${page.id}:body:Sayfa ${stamp}`,
        `regions:${region.id}:body:Bölge ${stamp}`,
        `references:${ref.id}:logo:Referans ${stamp}`,
        'homepage:homepage:layout.image:Ana Sayfa',
        'homepage:homepage:layout.mobileImage:Ana Sayfa',
        'homepage:homepage:layout.slides:Ana Sayfa',
        'siteSettings:siteSettings:defaultOgImage:Site Bilgileri',
      ].sort(),
    )
  })

  it('an unused photo has no rows; an unknown id is 404', async () => {
    const m = await photo()
    expect((await rest('admin', 'GET', `/media/${m}/where-used`)).json).toEqual({ uses: [], hero: false })
    expect((await rest('admin', 'GET', '/media/987654321/where-used')).status).toBe(404)
  })
})

describe('hero guard on trash', () => {
  it('refuses to trash the published hero image or mobileImage, with the Turkish message', async () => {
    const [img, mob] = [await photo(), await photo()]
    await publishHome({ image: img, mobileImage: mob })
    for (const id of [img, mob]) {
      const r = await trash('editor', id)
      expect(r.status).toBe(400)
      expect(JSON.stringify(r.json)).toContain('Önce yeni ana sayfa fotoğrafı seçin')
      expect((await payload.findByID({ collection: 'media', id, depth: 0 })).deletedAt ?? null).toBeNull()
    }
  })

  it('refuses a hero that is only in the latest homepage draft', async () => {
    const [live, drafted] = [await photo(), await photo()]
    await publishHome({ image: live })
    await homeDraft({ image: drafted })
    const r = await trash('admin', drafted)
    expect(r.status).toBe(400)
    expect(JSON.stringify(r.json)).toContain('Önce yeni ana sayfa fotoğrafı seçin')
  })

  it('#286: bulk Sil reports the hero photo as failed with the Turkish message and trashes the others', async () => {
    const [img, plain] = [await photo(), await photo()]
    await publishHome({ image: img })
    const r = await rest('editor', 'POST', '/media/bulk', { action: 'trash', ids: [img, plain] })
    expect(r.status).toBe(200)
    expect(r.json.done).toEqual([plain])
    expect(r.json.failed).toEqual([{ id: img, message: 'Önce yeni ana sayfa fotoğrafı seçin.' }])
    expect((await payload.findByID({ collection: 'media', id: img, depth: 0 })).deletedAt ?? null).toBeNull()
  })

  it('lets a slide go to the trash (decision 91)', async () => {
    const [img, slide] = [await photo(), await photo()]
    await publishHome({ image: img, slides: [slide] })
    expect((await trash('editor', slide)).status).toBe(200)
    expect((await payload.findByID({ collection: 'media', id: slide, depth: 0, trash: true })).deletedAt).toBeTruthy()
  })
})

describe('POST /api/media/:id/replace-hero', () => {
  it('stops while the homepage has an unpublished draft and publishes nothing', async () => {
    const [img, next] = [await photo(), await photo()]
    await publishHome({ image: img })
    await homeDraft({ image: img, subheading: `Bekleyen ${stamp}` })
    const r = await rest('editor', 'POST', `/media/${img}/replace-hero`, { newMediaId: next })
    expect(r.status).toBe(409)
    expect(r.json.message).toBe('Ana sayfada yayınlanmamış değişiklik var.')
    const pub = await payload.findGlobal({ slug: 'homepage', locale: tr, draft: false, depth: 0 })
    expect(pub.layout?.[0]).toMatchObject({ image: img })
    expect(JSON.stringify(pub)).not.toContain(`Bekleyen ${stamp}`)
    expect(send).not.toHaveBeenCalled()
  })

  it('without a draft swaps only image/mobileImage, publishes, and mails the owner (editor may)', async () => {
    const [img, slide, next] = [await photo(), await photo(), await photo()]
    await publishHome({ image: img, mobileImage: img, slides: [slide] })
    const before = await payload.findGlobal({ slug: 'homepage', locale: 'all', draft: false, depth: 0 })

    const r = await rest('editor', 'POST', `/media/${img}/replace-hero`, { newMediaId: next })
    expect(r.status).toBe(200)
    expect(r.json.fields).toEqual(['image', 'mobileImage'])

    const after = await payload.findGlobal({ slug: 'homepage', locale: 'all', draft: false, depth: 0 })
    const [b0, b1] = before.layout as unknown as Record<string, unknown>[]
    const [a0, a1] = after.layout as unknown as Record<string, unknown>[]
    expect(a0).toEqual({ ...b0, image: next, mobileImage: next })
    expect(a1).toEqual(b1)
    expect((a0!.heading as Record<string, string>)[other]).toBe(`[${other}] Hero ${stamp}`)
    expect(a0!.slides).toEqual([slide])
    // Nothing left pending: the latest version is the published one.
    expect((await payload.findGlobal({ slug: 'homepage', draft: true, depth: 0 }))._status).toBe('published')
    // Now the old photo may go to the trash.
    expect((await trash('editor', img)).status).toBe(200)

    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    const mail = send.mock.calls[0]![0] as { to: string; subject: string; html: string }
    expect(mail.to).toBe('owner-hero@test.local')
    expect(mail.subject).toMatch(/^Yayınlandı: Ana sayfa — /)
    expect(mail.html).toMatch(/href="[^"]*\/admin\/globals\/homepage"/)
  })

  it('after a slide went to the trash: a clear 409, the slides are never dropped silently', async () => {
    const [img, slide, next] = [await photo(), await photo(), await photo()]
    await publishHome({ image: img, slides: [slide] })
    expect((await trash('editor', slide)).status).toBe(200)
    const r = await rest('editor', 'POST', `/media/${img}/replace-hero`, { newMediaId: next })
    expect(r.status).toBe(409)
    expect(r.json.message).toContain('slaytlarında artık görünmeyen bir fotoğraf var')
    const pub = await payload.findGlobal({ slug: 'homepage', locale: tr, draft: false, depth: 0 })
    expect(pub.layout?.[0]).toMatchObject({ image: img, slides: [slide] })
    expect(send).not.toHaveBeenCalled()
  })

  it('refuses a photo that is not the hero, a missing or same new photo', async () => {
    const [img, slide] = [await photo(), await photo()]
    await publishHome({ image: img, slides: [slide] })
    expect((await rest('admin', 'POST', `/media/${slide}/replace-hero`, { newMediaId: img })).status).toBe(400)
    expect((await rest('admin', 'POST', `/media/${img}/replace-hero`, { newMediaId: img })).status).toBe(400)
    expect((await rest('admin', 'POST', `/media/${img}/replace-hero`, { newMediaId: 987654321 })).status).toBe(404)
    expect((await rest('admin', 'POST', `/media/${img}/replace-hero`, { newMediaId: 'x' })).status).toBe(400)
    expect(send).not.toHaveBeenCalled()
  })
})

describe('access', () => {
  it('anonymous is 401, a signed-in user without a staff role 403, on both endpoints', async () => {
    const m = await photo()
    expect((await rest('anon', 'GET', `/media/${m}/where-used`)).status).toBe(401)
    expect((await rest('anon', 'POST', `/media/${m}/replace-hero`, { newMediaId: m })).status).toBe(401)
    const nobody = { id: 999_278, collection: 'users', email: 'nobody@example.test' }
    for (const ep of [mediaWhereUsedEndpoint, mediaReplaceHeroEndpoint]) {
      const req = Object.assign(await createLocalReq({ user: nobody as never }, payload), { method: ep.method.toUpperCase(), routeParams: { id: String(m) } })
      expect((await ep.handler(req as never)).status).toBe(403)
    }
  })
})
