import { expect, test } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { login } from '../helpers/login'

// #395: the custom admin views keep Payload's side gutter, name themselves in the breadcrumb, and the Asistan
// suggestions sit together instead of spreading over the empty chat.
const run = Date.now()
const admin = { email: `views-ad-${run}@local.test`, password: `views-${run}`, name: 'E2E Views', role: 'admin' as const }
const VIEWS = [
  ['galeri', 'Fotoğraflar'],
  ['hazirlananlar', 'Hazırlananlar'],
  ['yeni-proje', 'Fotoğraflardan proje'],
  ['yeni-yazi', 'Yeni yazı'],
  ['cop-kutusu', 'Çöp kutusu'],
  ['kategori-metni', 'Kategori metni'],
  ['asistan', 'Asistan'],
] as const

test.describe('custom admin views (#395)', () => {
  test.describe.configure({ timeout: 180_000 })

  test.beforeAll(async () => {
    const payload = await getPayload({ config })
    await payload.create({ collection: 'users', data: admin })
  })

  test.afterAll(async () => {
    const payload = await getPayload({ config })
    await payload.delete({ collection: 'users', where: { email: { equals: admin.email } } })
  })

  for (const width of [390, 1440]) {
    test(`@${width}: the heading keeps the gutter and the breadcrumb names the view`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width, height: 900 } })
      const page = await context.newPage()
      await login({ page, user: admin })
      for (const [path, name] of VIEWS) {
        await page.goto(`/admin/${path}`)
        const h1 = page.locator('h1').first()
        await expect(h1).toBeVisible()
        const box = (await h1.boundingBox())!
        expect(box.x, `${path}: heading starts at the gutter`).toBeGreaterThanOrEqual(16)
        expect(box.x + box.width, `${path}: heading ends before the gutter`).toBeLessThanOrEqual(width - 16)
        await expect(page.locator('.step-nav__last'), path).toHaveText(name)
      }
      await context.close()
    })
  }

  test('a client navigation from a document to Asistan replaces its breadcrumb; the suggestions stay together', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await login({ page, user: admin })
    const payload = await getPayload({ config })
    const deck = (await payload.find({ collection: 'categories', where: { slug: { equals: 'e2e-deck' } }, limit: 1 })).docs[0]
    await page.goto(`/admin/collections/categories/${deck.id}`)
    await expect(page.locator('.step-nav')).toContainText('Kategoriler')
    // Client-side: the nav link, not a full load, so the previous page's step nav would linger.
    const link = page.locator('a[href$="/admin/asistan"]:visible').first()
    // At 1440 the nav starts closed (its links are in the DOM, under the page): open it first.
    const opener = page.locator('button[aria-label="Aç Menü"]:visible')
    if (await opener.count()) await opener.click()
    await link.click()
    await page.waitForURL('**/admin/asistan')
    await expect(page.locator('.step-nav__last')).toHaveText('Asistan')
    await expect(page.locator('.step-nav')).not.toContainText('Kategoriler')

    const tops = await page.locator('.kp-agent__pill').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top))
    const bottoms = await page.locator('.kp-agent__pill').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().bottom))
    const rows = [...new Set(tops.map(Math.round))].sort((a, b) => a - b)
    // Four pills in a 760px column wrap to two rows: the gap between them is what broke.
    expect(rows.length, 'pills wrap to at least two rows').toBeGreaterThanOrEqual(2)
    // Each next row starts within one gap (8px, plus rounding) of the previous row's bottom.
    for (let i = 1; i < rows.length; i++) expect(rows[i] - Math.max(...bottoms.filter((_, j) => Math.round(tops[j]) === rows[i - 1]))).toBeLessThanOrEqual(12)
  })
})
