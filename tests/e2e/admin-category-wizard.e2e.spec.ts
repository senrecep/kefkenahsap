import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { login } from '../helpers/login'

// #302: the category text wizard end to end against the fake model: category + notes → Hazırlanıyor → preview →
// "Taslağı kaydet" (no publish button) → the edit screen. The category's public text stays until someone publishes.
const run = Date.now()
const editor = { email: `catwiz-ed-${run}@local.test`, password: `catwiz-${run}`, name: 'Ahmet Usta', role: 'editor' as const }
const admin = { email: `catwiz-ad-${run}@local.test`, password: `catwiz-${run}`, name: 'E2E Catwiz Admin', role: 'admin' as const }
const name = `Deck E2E ${run}`
let categoryId: number

const audit = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).include('.kp-wizard').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
  expect(violations.filter((v) => v.impact === 'critical' || v.impact === 'serious').map((v) => v.id)).toEqual([])
}

test.describe('Kategori metni sihirbazı (#302)', () => {
  test.beforeAll(async () => {
    const payload = await getPayload({ config })
    // Admin first: on an empty DB the first account becomes an admin whatever its role says.
    for (const data of [admin, editor]) await payload.create({ collection: 'users', data })
    categoryId = (await payload.create({ collection: 'categories', locale: 'tr', data: { name, slug: `deck-e2e-${run}`, shortDesc: 'Eski açıklama', _status: 'published' } as never })).id
  })

  test.afterAll(async () => {
    const payload = await getPayload({ config })
    const users = await payload.find({ collection: 'users', where: { email: { in: [editor.email, admin.email] } }, depth: 0 })
    const runs = await payload.find({ collection: 'ai-runs', where: { user: { in: users.docs.map((u) => u.id) } }, depth: 0, pagination: false })
    await payload.delete({ collection: 'ai-usage', where: { docRef: { in: runs.docs.map((r) => `ai-runs:${r.id}`) } } })
    await payload.delete({ collection: 'ai-runs', where: { id: { in: runs.docs.map((r) => r.id) } } })
    await payload.delete({ collection: 'categories', id: categoryId })
    await payload.delete({ collection: 'users', where: { email: { in: [editor.email, admin.email] } } })
  })

  test('the menu shows "Kategoriler (metin)" and it opens the wizard', async ({ browser }) => {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage()
    await login({ page, user: editor })
    await page.locator('button[aria-label="Aç Menü"]:visible').click()
    const nav = page.locator('aside')
    // Wait for the slide-in to finish before clicking inside it.
    await expect.poll(async () => (await nav.boundingBox())?.width ?? 0).toBeGreaterThan(300)
    const link = nav.getByRole('link', { name: 'Kategoriler (metin)' })
    await expect(link).toBeVisible()
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(48)
    await link.click()
    await expect(page).toHaveURL(/\/admin\/kategori-metni$/)
    await expect(page.getByRole('heading', { name: 'Kategori metni', level: 1 })).toBeVisible()
  })

  test('phone: home card → category and notes → preview → Taslağı kaydet → edit screen', async ({ browser }) => {
    test.setTimeout(150_000)
    const page = await (await browser.newContext({ viewport: { width: 360, height: 800 } })).newPage()
    await login({ page, user: editor })
    await page.locator('.editor-home').getByRole('link', { name: /^Kategori metni/ }).click()
    await expect(page).toHaveURL(/\/admin\/kategori-metni$/)
    await expect(page.getByText('Adım 1 / 3')).toBeVisible()
    await audit(page)

    await page.getByLabel('Kategori').selectOption({ label: name })
    await page.getByLabel('Notlar (isteğe bağlı)').fill('İroko kullanıyoruz')
    await page.getByRole('button', { name: 'Metni hazırla' }).click()
    await expect(page).toHaveURL(/\/admin\/kategori-metni\?run=\d+$/)

    // The job answers in the background; the page polls and turns into the preview on its own.
    await expect(page.getByRole('heading', { name: 'Kontrol edin', level: 1 })).toBeVisible({ timeout: 60_000 })
    const preview = page.getByRole('article', { name: 'Önizleme' })
    await expect(preview).toContainText(`Taslak: ${name}`)
    await expect(preview).toContainText(`${name} nasıl yapılır?`)
    await expect(preview).toContainText('İroko kullanıyoruz')
    await expect(page.getByText('Bu kategoride metin var.')).toBeVisible()
    await expect(page.getByRole('button', { name: /Yayınla/ })).toHaveCount(0)
    for (const target of [page.getByRole('button', { name: 'Taslağı kaydet' }), page.getByRole('link', { name: 'Baştan yaz' })])
      expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(48)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
    await audit(page)

    await page.getByRole('button', { name: 'Taslağı kaydet' }).click()
    await expect(page.getByText('Taslak kaydedildi — sitede görünmüyor')).toBeVisible()
    await page.getByRole('link', { name: 'Düzenleme ekranında aç' }).click()
    await expect(page).toHaveURL(new RegExp(`/admin/collections/categories/${categoryId}`))

    const payload = await getPayload({ config })
    const draft = await payload.findByID({ collection: 'categories', id: categoryId, locale: 'tr', draft: true, depth: 0 })
    expect([draft._status, draft.shortDesc]).toEqual(['draft', `Taslak: ${name}`])
    const live = await payload.find({ collection: 'categories', locale: 'tr', draft: false, overrideAccess: false, depth: 0, where: { id: { equals: categoryId } } })
    expect(live.docs[0]?.shortDesc).toBe('Eski açıklama')
  })
})
