import AxeBuilder from '@axe-core/playwright'
import { expect, type Locator, type Page, test } from '@playwright/test'
import { getPayload, type Payload } from 'payload'
import sharp from 'sharp'

import config from '../../src/payload.config.js'
import { login } from '../helpers/login'

// #286 (decisions 69, 70, 86, 91, 96): Fotoğraflar "Sil" → the trash with the where-used list, the hero swap, a long
// "Geri al" toast, the Çöp kutusu pill with Geri yükle, and "Kalıcı sil" for the admin only.
const run = Date.now()
const owner = { email: `cop-owner-${run}@local.test`, password: `cop-${run}`, name: 'E2E Sahip', role: 'admin' as const }
const user = { email: `cop-${run}@local.test`, password: `cop-${run}`, name: 'E2E Çöp', role: 'editor' as const }
const cats: number[] = []
const projects: number[] = []
let beforeMain: Record<string, unknown> | undefined
let beforeLatest: { version: Record<string, unknown>; createdAt: string } | undefined

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
async function noCritical(page: Page, selector: string, what: string) {
  const { violations } = await new AxeBuilder({ page }).include(selector).withTags(TAGS).analyze()
  const critical = violations.filter((v) => v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)
  expect(critical, `axe critical violations on ${what}`).toEqual([])
}
async function tall(buttons: Locator) {
  for (const h of await buttons.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))) expect(h).toBeGreaterThanOrEqual(48)
}

async function setup(payload: Payload, label: string) {
  const name = `E2E Çöp ${label} ${run}`
  const category = (await payload.create({ collection: 'categories', locale: 'tr', data: { name } })).id
  cats.push(category)
  const data = await sharp({ create: { width: 160, height: 120, channels: 3, background: { r: 110, g: 85, b: 60 } } }).jpeg().toBuffer()
  const make = async (title: string, status: 'approved' | 'pending' = 'approved') =>
    (
      await payload.create({
        collection: 'media',
        locale: 'tr',
        context: { skipAi: true },
        data: { title, category, status, alt: `${title} tarifi` },
        file: { data, mimetype: 'image/jpeg', name: `${title.replace(/\s+/g, '-')}.jpg`, size: data.length },
      })
    ).id
  return { name, category, make }
}

const deletedAt = async (payload: Payload, id: number) => (await payload.findByID({ collection: 'media', id, depth: 0, trash: true })).deletedAt ?? null

async function openPhotos(page: Page, category: string) {
  await page.goto('/admin/galeri')
  await page.getByRole('button', { name: /^Tümü( \d+)?$/ }).click()
  await page.getByRole('combobox', { name: 'Kategori', exact: true }).selectOption({ label: category })
}

test.describe('Fotoğraflar delete and trash (#286)', () => {
  test.describe.configure({ mode: 'serial', timeout: 240_000 })

  test.beforeAll(async () => {
    const payload = await getPayload({ config })
    await payload.create({ collection: 'users', data: owner })
    await payload.create({ collection: 'users', data: user })
    beforeMain = (await payload.findGlobal({ slug: 'homepage', draft: false, depth: 0, locale: 'all' })) as never
    beforeLatest = (await payload.findGlobalVersions({ slug: 'homepage', where: { latest: { equals: true } }, limit: 1, depth: 0, locale: 'all' })).docs[0] as never
  })

  test.afterAll(async () => {
    const payload = await getPayload({ config })
    // The shared homepage as it was (same restore as tests/int/media-where-used.int.spec.ts).
    if (beforeMain) await payload.db.updateGlobal({ slug: 'homepage', data: beforeMain })
    if (beforeLatest)
      await payload.db.createGlobalVersion({ globalSlug: 'homepage', versionData: beforeLatest.version as never, autosave: false, createdAt: beforeLatest.createdAt, updatedAt: new Date().toISOString() })
    await payload.delete({ collection: 'projects', where: { id: { in: projects } } })
    await payload.delete({ collection: 'media', where: { category: { in: cats } }, trash: true })
    await payload.delete({ collection: 'categories', where: { id: { in: cats } } })
    await payload.delete({ collection: 'users', where: { email: { in: [owner.email, user.email] } } })
  })

  test('editor: Sil with the where-used list, a 10 s "Geri al", Çöp kutusu and bulk Sil / Geri yükle', async ({ browser }) => {
    const payload = await getPayload({ config })
    const { name: category, make } = await setup(payload, 'editör')
    const [used, b, c, d] = ['Kullanılan', 'B', 'C', 'D'].map((n) => `Foto ${n} ${run}`) as [string, string, string, string]
    const waiting = `Bekleyen ${run}`
    const ids: Record<string, number> = {}
    for (const t of [used, b, c, d]) ids[t] = await make(t)
    ids[waiting] = await make(waiting, 'pending')
    const project = await payload.create({ collection: 'projects', locale: 'tr', data: { title: `Proje Çöp ${run}`, _status: 'published', gallery: [ids[used]!] } as never })
    projects.push(project.id)

    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
    await login({ page, user })
    await openPhotos(page, category)
    await expect(page.locator('.galeri__card')).toHaveCount(5)

    // Decision 91: Onayla primary, Sil secondary — another colour, after it, ≥8px apart, both ≥48px.
    const card = page.locator('.galeri__card', { hasText: waiting })
    const approve = card.getByRole('button', { name: 'Onayla', exact: true })
    const del = card.getByRole('button', { name: `Sil: ${waiting}` })
    const [a, s] = [(await approve.boundingBox())!, (await del.boundingBox())!]
    expect(Math.max(s.x - (a.x + a.width), s.y - (a.y + a.height))).toBeGreaterThanOrEqual(8)
    expect(Math.min(a.height, s.height)).toBeGreaterThanOrEqual(48)
    const bg = (l: Locator) => l.evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(await bg(approve)).not.toBe(await bg(del))

    // Single Sil on a photo a project uses: the dialog lists the pages, then the photo goes to the trash.
    await page.getByRole('button', { name: `Sil: ${used}` }).click()
    const dialog = page.getByRole('dialog', { name: 'Fotoğraf çöp kutusuna taşınsın mı?' })
    await expect(dialog).toContainText('Fotoğraf çöp kutusuna gider. 7 gün içinde geri alabilirsiniz.')
    // The where-used read goes through every page twice (and compiles on first use in dev).
    await expect(dialog).toContainText('Bu fotoğraf şu sayfalarda kullanılıyor:', { timeout: 30_000 })
    await expect(dialog).toContainText(`Proje: Proje Çöp ${run}`)
    await expect(dialog).toContainText(`Kategori galerisi: ${category}`)
    await tall(dialog.getByRole('button'))
    await noCritical(page, '.galeri-dialog', 'the Sil dialog')
    await dialog.getByRole('button', { name: 'Evet, çöpe at' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.locator('.galeri__card', { hasText: used })).toHaveCount(0)
    await expect.poll(() => deletedAt(payload, ids[used]!)).not.toBeNull()

    // "Geri al" is still there after 10 s (Payload's default toast is 4 s) and brings the photo back.
    const toastItem = page.locator('.payload-toast-item', { hasText: '1 fotoğraf çöp kutusuna taşındı' })
    await expect(toastItem).toBeVisible()
    await page.waitForTimeout(10_500)
    await expect(toastItem).toBeVisible()
    const undo = toastItem.getByRole('button', { name: 'Geri al' })
    await tall(undo)
    await undo.click()
    await expect(page.locator('.payload-toast-item', { hasText: '1 fotoğraf geri alındı' })).toBeVisible()
    await expect.poll(() => deletedAt(payload, ids[used]!)).toBeNull()
    await expect(page.locator('.galeri__card', { hasText: used })).toHaveCount(1)

    // Sil again → Çöp kutusu: the days left, Geri yükle, and no "Kalıcı sil" for the editor (decision 86).
    await page.getByRole('button', { name: `Sil: ${used}` }).click()
    await dialog.getByRole('button', { name: 'Evet, çöpe at' }).click()
    await expect.poll(() => deletedAt(payload, ids[used]!)).not.toBeNull()
    await page.getByRole('button', { name: /^Çöp kutusu/ }).click()
    const trashed = page.locator('.galeri__card', { hasText: used })
    await expect(trashed).toContainText('7 gün sonra silinecek')
    await expect(page.locator('.galeri__card')).toHaveCount(1)
    await expect(page.getByRole('button', { name: /Kalıcı sil/ })).toHaveCount(0)
    await tall(trashed.getByRole('button', { name: /Geri yükle/ }))
    await noCritical(page, '.galeri', 'Çöp kutusu')
    await trashed.getByRole('button', { name: `Geri yükle: ${used}` }).click()
    await expect(page.locator('.galeri__bulk-note[role="status"]')).toContainText('1 fotoğraf geri yüklendi.')
    await expect(page.locator('.galeri__card')).toHaveCount(0)
    await expect.poll(() => deletedAt(payload, ids[used]!)).toBeNull()

    // Bulk Sil: three photos from the bulk bar, then all three back from Çöp kutusu with one Geri yükle.
    await page.getByRole('button', { name: /^Tümü( \d+)?$/ }).click()
    await expect(page.locator('.galeri__card')).toHaveCount(5)
    await page.getByRole('button', { name: 'Seç', exact: true }).click()
    for (const t of [b, c, d]) await page.getByRole('button', { name: new RegExp(`^${t}, .*: seç$`) }).click()
    const bar = page.getByRole('region', { name: 'Toplu işlem' })
    await expect(bar).toContainText('3 fotoğraf seçildi')
    await bar.getByRole('button', { name: 'Sil', exact: true }).click()
    const bulkDialog = page.getByRole('dialog', { name: '3 fotoğraf çöp kutusuna taşınsın mı?' })
    await expect(bulkDialog).toContainText('Bu fotoğraflar şu sayfalarda kullanılıyor:', { timeout: 30_000 })
    await bulkDialog.getByRole('button', { name: 'Evet, çöpe at' }).click()
    await expect(page.locator('.galeri__bulk-note[role="status"]')).toContainText('3 fotoğraf çöp kutusuna taşındı.')
    await expect(page.locator('.payload-toast-item', { hasText: '3 fotoğraf çöp kutusuna taşındı' })).toBeVisible()
    for (const t of [b, c, d]) await expect.poll(() => deletedAt(payload, ids[t]!)).not.toBeNull()
    await expect(page.locator('.galeri__card')).toHaveCount(2)

    await page.getByRole('button', { name: /^Çöp kutusu/ }).click()
    await expect(page.locator('.galeri__card')).toHaveCount(3)
    // Select mode stays on across pills (the selection itself is cleared, #285).
    await page.getByRole('button', { name: /^Tümünü seç/ }).click()
    await expect(bar.getByRole('button', { name: 'Sil', exact: true })).toHaveCount(0)
    await bar.getByRole('button', { name: 'Geri yükle' }).click()
    await expect(page.locator('.galeri__bulk-note[role="status"]')).toContainText('3 fotoğraf geri yüklendi.')
    for (const t of [b, c, d]) await expect.poll(() => deletedAt(payload, ids[t]!)).toBeNull()

    // Payload's own media trash list is not for the editor: it lands on Fotoğraflar' Çöp kutusu.
    await page.goto('/admin/collections/media/trash')
    await page.waitForURL(/\/admin\/galeri\?durum=cop$/)
    await expect(page.getByRole('button', { name: /^Çöp kutusu/ })).toHaveAttribute('aria-pressed', 'true')
    await page.context().close()
  })

  test('hero photo: Evet is disabled until a new one is picked; a pending homepage draft stops; the pick is published', async ({ browser }) => {
    const payload = await getPayload({ config })
    const { name: category, make } = await setup(payload, 'hero')
    const hero = `Ana foto ${run}`
    const next = `Yeni ana foto ${run}`
    const heroId = await make(hero)
    const nextId = await make(next)
    const publishHome = (image: number) =>
      payload.updateGlobal({ slug: 'homepage', locale: 'tr', data: { _status: 'published', layout: [{ blockType: 'hero', heading: `Hero ${run}`, image, mobileImage: null, slides: [] }] } as never })
    await publishHome(heroId)

    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage()
    await login({ page, user })
    await openPhotos(page, category)
    await page.getByRole('button', { name: `Sil: ${hero}` }).click()
    const dialog = page.getByRole('dialog', { name: 'Fotoğraf çöp kutusuna taşınsın mı?' })
    await expect(dialog).toContainText('Bu fotoğraf ana sayfanın büyük fotoğrafı. Önce yerine başka bir fotoğraf seçin.', { timeout: 30_000 })
    await expect(dialog).toContainText('Ana sayfa')
    const yes = dialog.getByRole('button', { name: 'Evet, çöpe at' })
    await expect(yes).toBeDisabled()
    await noCritical(page, '.galeri-dialog', 'the hero Sil dialog')

    // A pending homepage draft: the swap would publish it, so it stops with a warning and nothing changes.
    await payload.updateGlobal({ slug: 'homepage', locale: 'tr', draft: true, data: { layout: [{ blockType: 'hero', heading: `Taslak ${run}`, image: heroId, mobileImage: null, slides: [] }] } as never })
    await dialog.getByRole('radio', { name: next }).check()
    await expect(yes).toBeEnabled()
    await yes.click()
    await expect(dialog.getByRole('alert')).toContainText('Ana sayfada yayınlanmamış değişiklik var.')
    await expect(dialog).toBeVisible()
    expect(await deletedAt(payload, heroId)).toBeNull()
    expect((await payload.findGlobal({ slug: 'homepage', locale: 'tr', draft: false, depth: 0 })).layout?.[0]).toMatchObject({ image: heroId })

    // Without the draft the pick is published as the hero and the old photo goes to the trash.
    await publishHome(heroId)
    await yes.click()
    await expect(dialog).toBeHidden()
    await expect.poll(async () => (await payload.findGlobal({ slug: 'homepage', locale: 'tr', draft: false, depth: 0 })).layout?.[0]).toMatchObject({ image: nextId })
    await expect.poll(() => deletedAt(payload, heroId)).not.toBeNull()
    await page.context().close()
  })

  test('admin: "Kalıcı sil" in Çöp kutusu after typing SİL', async ({ browser }) => {
    const payload = await getPayload({ config })
    const { name: category, make } = await setup(payload, 'admin')
    const gone = `Kalıcı ${run}`
    const id = await make(gone)
    await payload.update({ collection: 'media', id, data: { deletedAt: new Date().toISOString() }, context: { skipAi: true } })

    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
    await login({ page, user: owner })
    await openPhotos(page, category)
    await page.getByRole('button', { name: /^Çöp kutusu/ }).click()
    await page.getByRole('button', { name: `Kalıcı sil: ${gone}` }).click()
    const dialog = page.getByRole('dialog', { name: 'Kalıcı olarak silinsin mi?' })
    const confirm = dialog.getByRole('button', { name: 'Kalıcı sil' })
    await expect(confirm).toBeDisabled()
    await dialog.getByRole('textbox', { name: 'Onaylamak için SİL yazın' }).fill('sil')
    await confirm.click()
    await expect(page.locator('.galeri__bulk-note[role="status"]')).toContainText('1 fotoğraf kalıcı olarak silindi.')
    await expect.poll(async () => (await payload.find({ collection: 'media', where: { id: { equals: id } }, trash: true, depth: 0 })).totalDocs).toBe(0)
    await page.context().close()
  })
})
