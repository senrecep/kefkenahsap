import { expect, test } from '@playwright/test'
import { getPayload } from 'payload'
import sharp from 'sharp'

import config from '../../src/payload.config.js'
import { login } from '../helpers/login'

// #289 (decision 68): the editor edits a photo in a panel inside Fotoğraflar; Payload's Görseller screens send him back
// to Fotoğraflar on the server. The photo pickers in the project and guide forms keep working for him.
const run = Date.now()
// The first account ever created becomes admin, so an admin is made first.
const owner = { email: `duzenle-owner-${run}@local.test`, password: `duzenle-${run}`, name: 'E2E Sahip', role: 'admin' as const }
const user = { email: `duzenle-${run}@local.test`, password: `duzenle-${run}`, name: 'E2E Düzenle', role: 'editor' as const }
const categoryName = `E2E Düzenle ${run}`
const otherCategory = `E2E Düzenle B ${run}`
const tagName = `E2E Etiket ${run}`
let photoId: number
let suggestedId: number
let categoryIds: number[] = []
let tagId: number
let projectId: number
let guideId: number
const uploaded: string[] = []

test.describe('Fotoğraflar düzenleme paneli ve Görseller yönlendirmesi (#289)', () => {
  test.describe.configure({ mode: 'serial', timeout: 180_000 })

  test.beforeAll(async () => {
    const payload = await getPayload({ config })
    await payload.create({ collection: 'users', data: owner })
    await payload.create({ collection: 'users', data: user })
    categoryIds = [
      (await payload.create({ collection: 'categories', locale: 'tr', data: { name: categoryName } })).id,
      (await payload.create({ collection: 'categories', locale: 'tr', data: { name: otherCategory } })).id,
    ]
    tagId = (await payload.create({ collection: 'tags', locale: 'tr', data: { name: tagName, axis: 'type' } })).id
    projectId = (await payload.create({ collection: 'projects', locale: 'tr', draft: true, data: { title: `E2E Proje ${run}` } })).id
    guideId = (await payload.create({ collection: 'guides', locale: 'tr', draft: true, data: { title: `E2E Yazı ${run}` } })).id
    const data = await sharp({ create: { width: 160, height: 120, channels: 3, background: { r: 120, g: 90, b: 60 } } }).jpeg().toBuffer()
    photoId = (
      await payload.create({
        collection: 'media',
        locale: 'tr',
        context: { skipAi: true },
        data: { title: `Düzenle ${run}`, alt: `Düzenle ${run} için tarif`, status: 'pending', category: categoryIds[0] },
        file: { data, mimetype: 'image/jpeg', name: `duzenle-${run}.jpg`, size: data.length },
      })
    ).id
    // A pending photo already carrying the tag its AI suggestion names (#183 attaches such tags on approval).
    suggestedId = (
      await payload.create({
        collection: 'media',
        locale: 'tr',
        context: { skipAi: true },
        data: {
          title: `Öneri ${run}`,
          alt: `Öneri ${run} için tarif`,
          status: 'pending',
          category: categoryIds[0],
          tags: [tagId],
          aiSuggestion: { promptVersion: 'tagImage@4', model: 'fake/model', at: '2026-10-17T09:00:00.000Z', tags: { type: [tagName], wood: [], setting: [], finish: [], stage: [] }, confidence: 0.9, categoryAgrees: true },
        },
        file: { data, mimetype: 'image/jpeg', name: `oneri-${run}.jpg`, size: data.length },
      })
    ).id
  })

  test.afterAll(async () => {
    const payload = await getPayload({ config })
    await payload.delete({ collection: 'projects', id: projectId }).catch(() => null)
    await payload.delete({ collection: 'guides', id: guideId }).catch(() => null)
    await payload.delete({ collection: 'media', where: { or: [{ id: { in: [photoId, suggestedId] } }, { filename: { in: uploaded } }] }, trash: true }).catch(() => null)
    await payload.delete({ collection: 'tags', id: tagId }).catch(() => null)
    await payload.delete({ collection: 'categories', where: { id: { in: categoryIds } } }).catch(() => null)
    await payload.delete({ collection: 'users', where: { email: { in: [owner.email, user.email] } } })
  })

  test('editor: every Görseller URL lands on Fotoğraflar; the admin keeps the list', async ({ browser }) => {
    const page = await (await browser.newContext()).newPage()
    await login({ page, user })
    for (const path of ['/admin/collections/media', `/admin/collections/media/${photoId}`, '/admin/collections/media/create']) {
      await page.goto(path)
      await page.waitForURL(/\/admin\/galeri$/)
      await expect(page.getByRole('heading', { level: 1, name: 'Fotoğraflar' })).toBeVisible()
    }
    await page.goto('/admin/collections/media/trash')
    await page.waitForURL(/\/admin\/galeri\?durum=cop$/)
    await page.context().close()

    const admin = await (await browser.newContext()).newPage()
    await login({ page: admin, user: owner })
    await admin.goto('/admin/collections/media')
    await expect(admin).toHaveURL(/\/admin\/collections\/media$/)
    await expect(admin.getByRole('heading', { level: 1, name: 'Görseller' })).toBeVisible()
    await admin.goto(`/admin/collections/media/${photoId}`)
    await expect(admin).toHaveURL(new RegExp(`/admin/collections/media/${photoId}$`))
    await expect(admin.locator('#field-title')).toHaveValue(`Düzenle ${run}`)
    await admin.context().close()
  })

  test('editor: the edit panel saves category, tags, caption and status', async ({ browser }) => {
    const payload = await getPayload({ config })
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
    await login({ page, user })
    await page.goto('/admin/galeri')
    await page.getByRole('combobox', { name: 'Kategori', exact: true }).selectOption({ label: categoryName })
    await page.getByRole('button', { name: new RegExp(`^Düzenle ${run}, .*: düzenle$`) }).click()
    const panel = page.getByRole('dialog', { name: 'Fotoğrafı düzenle' })
    await expect(panel.getByLabel('Başlık')).toBeFocused()
    await panel.getByLabel('Açıklama').fill('Bahçede iroko deck')
    await panel.getByRole('combobox', { name: 'Kategori' }).selectOption({ label: otherCategory })
    await panel.getByRole('group', { name: 'Ürün türü' }).getByLabel(tagName).check()
    await panel.getByRole('group', { name: 'Durum' }).getByLabel('Gizli').check()
    // Only the admin opens Payload's full form.
    await expect(panel.getByRole('link', { name: 'Gelişmiş düzenle' })).toHaveCount(0)
    await panel.getByRole('button', { name: 'Kaydet', exact: true }).click()
    await expect(panel).toHaveCount(0)
    await expect(page.locator(`.galeri__card[data-id="${photoId}"] .galeri__badge`)).toHaveText('Gizli')

    const saved = await payload.findByID({ collection: 'media', id: photoId, locale: 'tr', depth: 0 })
    expect([saved.category, saved.tags, saved.caption, saved.status]).toEqual([categoryIds[1], [tagId], 'Bahçede iroko deck', 'hidden'])

    // Reopened, the panel shows what was saved; Escape closes it without a change.
    await page.getByRole('button', { name: new RegExp(`^Düzenle ${run}, .*: düzenle$`) }).click()
    await expect(panel.getByRole('combobox', { name: 'Kategori' })).toHaveValue(String(categoryIds[1]))
    await expect(panel.getByLabel(tagName)).toBeChecked()
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await page.context().close()
  })

  test('editor: a suggested tag he unticks stays off when he saves and approves at once', async ({ browser }) => {
    const payload = await getPayload({ config })
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
    await login({ page, user })
    await page.goto('/admin/galeri')
    await page.getByRole('combobox', { name: 'Kategori', exact: true }).selectOption({ label: categoryName })
    await page.getByRole('button', { name: new RegExp(`^Öneri ${run}, .*: düzenle$`) }).click()
    const panel = page.getByRole('dialog', { name: 'Fotoğrafı düzenle' })
    await panel.getByRole('group', { name: 'Ürün türü' }).getByLabel(tagName).uncheck()
    await panel.getByRole('button', { name: 'Kaydet ve onayla' }).click()
    await expect(panel).toHaveCount(0)
    const saved = await payload.findByID({ collection: 'media', id: suggestedId, locale: 'tr', depth: 0 })
    expect([saved.status, saved.tags]).toEqual(['approved', []])
    await page.context().close()
  })

  test('editor: the project and guide forms still pick, upload and save photos', async ({ browser }) => {
    const payload = await getPayload({ config })
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
    await login({ page, user })
    const jpeg = async (name: string) => {
      uploaded.push(`${name}.webp`)
      const buffer = await sharp({ create: { width: 900, height: 600, channels: 3, background: { r: 100, g: 70, b: 50 } } }).jpeg().toBuffer()
      return { name: `${name}.jpg`, mimeType: 'image/jpeg', buffer }
    }
    const pickExisting = async (field: string) => {
      await page.locator(`#field-${field}`).getByRole('button', { name: 'Varolanlardan seç' }).click()
      // Payload's list drawer, newest first: the photo made for this run is on its first page.
      await page.getByRole('button', { name: new RegExp(`^duzenle-${run}\\.webp`) }).click()
      await expect(page.locator('.drawer--is-open')).toHaveCount(0)
    }
    const uploadNew = async (field: string, name: string) => {
      await page.locator(`#field-${field}`).getByRole('button', { name: 'Yeni oluştur' }).click()
      const drawer = page.locator('.drawer--is-open')
      await drawer.locator('input[type="file"]').setInputFiles(await jpeg(name))
      await drawer.getByRole('button', { name: 'Kaydet' }).click()
      await expect(page.locator('.drawer--is-open')).toHaveCount(0, { timeout: 60_000 })
    }

    await page.goto(`/admin/collections/projects/${projectId}`)
    await page.getByRole('button', { name: 'Görseller' }).click()
    await pickExisting('cover')
    await uploadNew('gallery', `proje-galeri-${run}`)
    await page.getByRole('button', { name: 'Taslağı kaydet' }).click()
    await expect.poll(async () => {
      const p = await payload.findByID({ collection: 'projects', id: projectId, draft: true, locale: 'tr', depth: 1 })
      return [typeof p.cover === 'object' ? p.cover?.id : p.cover, (p.gallery ?? []).map((m) => (typeof m === 'object' ? m.filename : m))]
    }).toEqual([photoId, [`proje-galeri-${run}.webp`]])

    const guideCover = async () => {
      const g = await payload.findByID({ collection: 'guides', id: guideId, draft: true, locale: 'tr', depth: 1 })
      return typeof g.cover === 'object' ? g.cover?.filename : g.cover
    }
    await page.goto(`/admin/collections/guides/${guideId}`)
    await page.getByRole('button', { name: 'Görseller' }).click()
    await pickExisting('cover')
    await page.getByRole('button', { name: 'Taslağı kaydet' }).click()
    await expect.poll(guideCover).toBe(`duzenle-${run}.webp`)
    // Then a new upload in place of the picked one.
    await page.locator('#field-cover .upload-relationship-details__remove').click()
    await uploadNew('cover', `yazi-kapak-${run}`)
    await page.getByRole('button', { name: 'Taslağı kaydet' }).click()
    await expect.poll(guideCover).toBe(`yazi-kapak-${run}.webp`)
    await page.context().close()
  })
})
