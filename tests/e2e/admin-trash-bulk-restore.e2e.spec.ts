import { expect, type Page, test } from '@playwright/test'
import { getPayload } from 'payload'
import sharp from 'sharp'

import config from '../../src/payload.config.js'
import { login } from '../helpers/login'

// #393 (decision 108, extends 93): Payload's bulk "Geri yükle" on a trash list is the admin's only. The editor never
// reaches the trash lists of the drafts collections or of media (EditorTrashRedirect #292, hiddenFromEditor,
// editorMediaRedirect #289); he restores from Çöp kutusu. The server refusal stays (#283, tests/int/trash-restore).
const run = Date.now()
const admin = { email: `tbr-ad-${run}@local.test`, password: `tbr-${run}`, name: 'E2E Toplu Admin', role: 'admin' as const }
const editor = { email: `tbr-ed-${run}@local.test`, password: `tbr-${run}`, name: 'E2E Toplu Editör', role: 'editor' as const }
const guide = { title: `E2E Toplu Yazı ${run}`, slug: `e2e-toplu-yazi-${run}` }
const ids: { guide?: number; media?: number; category?: number } = {}

const bulkRestore = (page: Page) => page.locator('.restore-documents__toggle')
// Payload's RestoreButton on a trashed doc (no class of its own).
const restoreButton = (page: Page) => page.getByRole('button', { name: 'Geri Yükle', exact: true })

/** Selects a row of a Payload trash list: RestoreMany renders only once something is selected. */
async function selectRow(page: Page, id: number) {
  await page.locator('.table tbody tr', { has: page.locator(`a[href$="/trash/${id}"]`) }).locator('input[type="checkbox"]').check()
  await expect(page.locator('.list-selection')).toBeVisible()
}

test.describe('Payload trash list bulk Geri yükle (#393)', () => {
  test.describe.configure({ mode: 'serial', timeout: 120_000 })

  test.beforeAll(async () => {
    const payload = await getPayload({ config })
    // Admin first: on an empty DB the first account becomes an admin whatever its role says.
    for (const data of [admin, editor]) await payload.create({ collection: 'users', data })
    const now = new Date().toISOString()
    ids.guide = (await payload.create({ collection: 'guides', locale: 'tr', context: { skipAi: true }, data: { ...guide, _status: 'published' } as never })).id
    await payload.update({ collection: 'guides', id: ids.guide, context: { skipAi: true }, data: { deletedAt: now } as never })
    ids.category = (await payload.create({ collection: 'categories', locale: 'tr', data: { name: `E2E Toplu Kategori ${run}` } })).id
    const data = await sharp({ create: { width: 160, height: 120, channels: 3, background: { r: 110, g: 85, b: 60 } } }).jpeg().toBuffer()
    ids.media = (
      await payload.create({
        collection: 'media',
        locale: 'tr',
        context: { skipAi: true },
        data: { title: `E2E Toplu Foto ${run}`, category: ids.category, status: 'approved', alt: 'E2E toplu foto' },
        file: { data, mimetype: 'image/jpeg', name: `e2e-toplu-foto-${run}.jpg`, size: data.length },
      })
    ).id
    await payload.update({ collection: 'media', id: ids.media, context: { skipAi: true }, data: { deletedAt: now } as never })
  })

  test.afterAll(async () => {
    const payload = await getPayload({ config })
    if (ids.guide) await payload.delete({ collection: 'guides', id: ids.guide, trash: true }).catch(() => {})
    if (ids.media) await payload.delete({ collection: 'media', id: ids.media, trash: true }).catch(() => {})
    if (ids.category) await payload.delete({ collection: 'categories', id: ids.category }).catch(() => {})
    await payload.delete({ collection: 'users', where: { email: { in: [editor.email, admin.email] } } })
  })

  test('admin: bulk Geri yükle on the guides and media trash lists, Restore on a trashed guide', async ({ page }) => {
    await login({ page, user: admin })
    for (const [collection, id] of [['guides', ids.guide!], ['media', ids.media!]] as const) {
      await page.goto(`/admin/collections/${collection}/trash`)
      await selectRow(page, id)
      await expect(bulkRestore(page)).toBeVisible()
    }
    await page.goto(`/admin/collections/guides/trash/${ids.guide}`)
    await expect(restoreButton(page)).toBeVisible()
  })

  test('editor: the drafts collections and media trash lists send him to Çöp kutusu / Fotoğraflar', async ({ page }) => {
    await login({ page, user: editor })
    for (const collection of ['guides', 'projects', 'categories']) {
      await page.goto(`/admin/collections/${collection}/trash`)
      await expect(page).toHaveURL(/\/admin\/cop-kutusu$/)
      await expect(bulkRestore(page)).toHaveCount(0)
    }
    await page.goto('/admin/collections/media/trash')
    await expect(page).toHaveURL(/\/admin\/galeri\?durum=cop$/)
    await expect(bulkRestore(page)).toHaveCount(0)
  })

  test('editor: regions and pages are hidden from him, their trash list is not found', async ({ page }) => {
    await login({ page, user: editor })
    for (const collection of ['regions', 'pages']) {
      await page.goto(`/admin/collections/${collection}/trash`)
      await expect(page.getByRole('heading', { name: 'Hiçbir şey bulunamadı' })).toBeVisible()
      await expect(page.locator('.table')).toHaveCount(0)
    }
  })

  test('editor: a trashed guide opened by its address has no Restore (decision 93)', async ({ page }) => {
    await login({ page, user: editor })
    await page.goto(`/admin/collections/guides/trash/${ids.guide}`)
    await expect(page.getByRole('heading', { name: guide.title })).toBeVisible()
    await expect(restoreButton(page)).toHaveCount(0)
  })
})
