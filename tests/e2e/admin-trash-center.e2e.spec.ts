import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { login } from '../helpers/login'

// #292 (decisions 69, 86): the Çöp kutusu card on the editor home opens one list of every collection's trash. A trashed
// project comes back published through "Geri yükle"; "Kalıcı sil" and "Çöpü boşalt" are the admin's only.
const run = Date.now()
const admin = { email: `copm-ad-${run}@local.test`, password: `copm-${run}`, name: 'E2E Çöp Admin', role: 'admin' as const }
const editor = { email: `copm-ed-${run}@local.test`, password: `copm-${run}`, name: 'E2E Çöp Editör', role: 'editor' as const }
const project = { title: `E2E Çöp Proje ${run}`, slug: `e2e-cop-proje-${run}` }
const guide = { title: `E2E Çöp Yazı ${run}`, slug: `e2e-cop-yazi-${run}` }
const tagName = `E2E Çöp Etiket ${run}`
const ids: { project?: number; guide?: number; tag?: number } = {}

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
async function noCritical(page: Page, selector = '.cop') {
  const { violations } = await new AxeBuilder({ page }).include(selector).withTags(TAGS).analyze()
  const critical = violations.filter((v) => v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)
  expect(critical, 'axe critical violations on Çöp kutusu').toEqual([])
}

async function tall(page: Page, selector: string) {
  for (const h of await page.locator(selector).evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))) expect(h).toBeGreaterThanOrEqual(48)
}

/** Same-origin fetch from the logged-in page: the editor's own "Sil". */
const post = (page: Page, path: string) => page.evaluate(async (p) => (await fetch(p, { method: 'POST', credentials: 'include' })).status, path)

test.describe('Çöp kutusu screen (#292)', () => {
  test.describe.configure({ mode: 'serial', timeout: 180_000 })

  test.beforeAll(async () => {
    const payload = await getPayload({ config })
    // Admin first: on an empty DB the first account becomes an admin whatever its role says.
    for (const data of [admin, editor]) await payload.create({ collection: 'users', data })
    ids.project = (await payload.create({ collection: 'projects', locale: 'tr', context: { skipAi: true }, data: { ...project, _status: 'published' } as never })).id
    ids.guide = (await payload.create({ collection: 'guides', locale: 'tr', context: { skipAi: true }, data: { ...guide, _status: 'published' } as never })).id
    ids.tag = (await payload.create({ collection: 'tags', locale: 'tr', data: { name: tagName, axis: 'type' } as never })).id
  })

  test.afterAll(async () => {
    const payload = await getPayload({ config })
    if (ids.project) await payload.delete({ collection: 'projects', id: ids.project, trash: true }).catch(() => {})
    if (ids.guide) await payload.delete({ collection: 'guides', id: ids.guide, trash: true }).catch(() => {})
    if (ids.tag) await payload.delete({ collection: 'tags', id: ids.tag, trash: true }).catch(() => {})
    await payload.delete({ collection: 'users', where: { email: { in: [editor.email, admin.email] } } })
  })

  test('editor: delete a project → Çöp kutusu card → Geri yükle → published again; no Kalıcı sil', async ({ page }) => {
    expect((await page.goto(`/tr/projeler/${project.slug}`))?.status()).toBe(200)

    await login({ page, user: editor })
    expect(await post(page, `/api/projects/${ids.project}/trash`)).toBe(200)
    expect((await page.goto(`/tr/projeler/${project.slug}`))?.status()).toBe(404)

    await page.goto('/admin')
    await page.locator('.editor-home').getByRole('link', { name: /^Çöp kutusu/ }).click()
    await expect(page).toHaveURL(/\/admin\/cop-kutusu$/)

    const row = page.locator('.cop__row', { hasText: project.title })
    await expect(row).toContainText('Proje')
    await expect(row).toContainText('7 gün sonra silinecek')
    // Editor: restore only (decision 86).
    await expect(page.getByRole('button', { name: /Kalıcı sil/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Çöpü boşalt' })).toHaveCount(0)

    // ≥48px targets for every control in the list.
    await tall(page, '.cop button, .cop__pick')
    await noCritical(page)

    // Type filter: "Proje" shows the project, not other kinds.
    await page.getByRole('group', { name: 'Türe göre göster' }).getByRole('button', { name: /^Proje/ }).click()
    await expect(page.locator('.cop__row').filter({ hasNotText: 'Proje ·' })).toHaveCount(0)

    await row.getByRole('button', { name: `Geri yükle: ${project.title}` }).click()
    await expect(page.locator('.galeri__bulk-note')).toContainText('1 öğe geri yüklendi.')
    await expect(row).toHaveCount(0)

    // Back to the pre-trash state: published (#283).
    expect((await page.goto(`/tr/projeler/${project.slug}`))?.status()).toBe(200)
  })

  test('editor: bulk Geri yükle brings a project and a guide back together', async ({ page }) => {
    await login({ page, user: editor })
    expect(await post(page, `/api/projects/${ids.project}/trash`)).toBe(200)
    expect(await post(page, `/api/guides/${ids.guide}/trash`)).toBe(200)

    await page.goto('/admin/cop-kutusu')
    for (const title of [project.title, guide.title]) await page.getByRole('checkbox', { name: `Seç: ${title}` }).check()
    await page.getByRole('button', { name: 'Seçilenleri geri yükle (2)' }).click()
    await expect(page.locator('.galeri__bulk-note')).toContainText('2 öğe geri yüklendi.')
    for (const title of [project.title, guide.title]) await expect(page.locator('.cop__row', { hasText: title })).toHaveCount(0)
    expect((await page.goto(`/tr/projeler/${project.slug}`))?.status()).toBe(200)
  })

  test('admin: Kalıcı sil per row and Çöpü boşalt are there; deleting for good asks for SİL', async ({ page }) => {
    const payload = await getPayload({ config })
    await payload.update({ collection: 'tags', id: ids.tag!, data: { deletedAt: new Date().toISOString() } as never })

    await login({ page, user: admin })
    await page.goto('/admin/cop-kutusu')
    const row = page.locator('.cop__row', { hasText: tagName })
    await expect(row).toContainText('Etiket')
    await expect(page.getByRole('button', { name: 'Çöpü boşalt' })).toBeVisible()
    await tall(page, '.cop button, .cop__pick')
    await noCritical(page)

    await row.getByRole('button', { name: `Kalıcı sil: ${tagName}` }).click()
    const dialog = page.getByRole('dialog')
    const confirm = dialog.getByRole('button', { name: 'Kalıcı sil' })
    await expect(confirm).toBeDisabled()
    await tall(page, 'dialog[open] button, dialog[open] input')
    await noCritical(page, 'dialog[open]')
    await dialog.getByLabel('Onaylamak için SİL yazın').fill('sil')
    await confirm.click()
    await expect(page.locator('.galeri__bulk-note')).toContainText('1 öğe kalıcı olarak silindi.')
    await expect(row).toHaveCount(0)
    expect((await payload.count({ collection: 'tags', where: { id: { equals: ids.tag } }, trash: true })).totalDocs).toBe(0)
    ids.tag = undefined
  })
})
