import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'
import { getPayload } from 'payload'
import sharp from 'sharp'

import config from '../../src/payload.config.js'
import { login } from '../helpers/login'

// #284 (karar 68, 91): Fotoğraflar shows every photo, not one category: Tümü / Onay bekleyen / Kategorisiz pills, a category
// filter, search in the title and tarif (alt), and 48 photos per "Daha fazla göster" page. The card has no Sil button (#286).
const run = Date.now()
// The first account ever created becomes admin, so an admin is made first: the editor is who this screen is for.
const owner = { email: `fotograflar-owner-${run}@local.test`, password: `fotograflar-${run}`, name: 'E2E Sahip', role: 'admin' as const }
const user = { email: `fotograflar-${run}@local.test`, password: `fotograflar-${run}`, name: 'E2E Fotoğraflar', role: 'editor' as const }
const categoryName = `E2E Fotoğraflar ${run}`
const APPROVED = 49 // with the 2 pending ones: 51 in the category, one full page of 48 and 3 more
const word = `pergolaxyz${run}`
let categoryId: number
let looseId: number

async function audit(page: Page) {
  const { violations } = await new AxeBuilder({ page }).include('.galeri').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
  const critical = violations.filter((v) => v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)
  expect(critical, 'axe critical violations on Fotoğraflar').toEqual([])
}

test.describe('Fotoğraflar (#284)', () => {
  test.describe.configure({ mode: 'serial', timeout: 300_000 })

  test.beforeAll(async () => {
    test.setTimeout(300_000)
    const payload = await getPayload({ config })
    await payload.create({ collection: 'users', data: owner })
    await payload.create({ collection: 'users', data: user })
    categoryId = (await payload.create({ collection: 'categories', locale: 'tr', data: { name: categoryName } })).id
    const data = await sharp({ create: { width: 160, height: 120, channels: 3, background: { r: 120, g: 90, b: 60 } } }).jpeg().toBuffer()
    const make = (name: string, extra: Record<string, unknown>) =>
      payload.create({
        collection: 'media',
        locale: 'tr',
        context: { skipAi: true },
        data: { title: name, alt: `${name} için tarif`, ...extra },
        file: { data, mimetype: 'image/jpeg', name: `${name.replace(/\s+/g, '-')}.jpg`, size: data.length },
      })
    for (let i = 1; i <= APPROVED; i++) await make(`Sitede ${run} ${i}`, { category: categoryId, status: 'approved' })
    await make(`Bekleyen ${run} 1`, { category: categoryId, status: 'pending' })
    await make(`Bekleyen ${run} 2`, { category: categoryId, status: 'pending', alt: `Bahçede ${word} detayı` })
    looseId = (await make(`Kategorisiz ${run}`, { status: 'pending' })).id
  })

  test.afterAll(async () => {
    const payload = await getPayload({ config })
    await payload.delete({ collection: 'media', where: { or: [{ category: { equals: categoryId } }, { id: { equals: looseId } }] } })
    await payload.delete({ collection: 'categories', id: categoryId })
    await payload.delete({ collection: 'users', where: { email: { in: [owner.email, user.email] } } })
  })

  for (const [device, viewport] of [
    ['phone', { width: 390, height: 844 }],
    ['desktop', { width: 1440, height: 900 }],
  ] as const)
    test(`filters, search and paging on ${device}`, async ({ browser }) => {
      const page = await (await browser.newContext({ viewport })).newPage()
      await login({ page, user })
      await page.goto('/admin/galeri')
      await expect(page.getByRole('heading', { level: 1, name: 'Fotoğraflar' })).toBeVisible()
      await expect(page.locator('a[href="/admin/collections/users"]'), 'runs as an editor').toHaveCount(0)
      const cards = page.locator('.galeri__card')
      const pill = (name: string) => page.getByRole('group', { name: 'Duruma göre göster' }).getByRole('button', { name: new RegExp(`^${name}`) })

      // Karar 91: something waits, so the screen opens on "Onay bekleyen".
      await expect(pill('Onay bekleyen')).toHaveAttribute('aria-pressed', 'true')

      // Category filter: only this category's two pending photos.
      await page.getByRole('combobox', { name: 'Kategori', exact: true }).selectOption({ label: categoryName })
      await expect(pill('Onay bekleyen')).toHaveText('Onay bekleyen 2')
      await expect(cards).toHaveCount(2)
      await expect(cards.filter({ hasText: `Kategorisiz ${run}` })).toHaveCount(0)

      // Tümü: one page of 48, then the last 3; the button goes once nothing is left.
      await pill('Tümü').click()
      await expect(pill('Tümü')).toHaveText(`Tümü ${APPROVED + 2}`)
      await expect(cards).toHaveCount(48)
      await expect(page.getByText(`48 / ${APPROVED + 2} fotoğraf gösteriliyor`)).toBeVisible()
      await page.getByRole('button', { name: 'Daha fazla göster' }).click()
      await expect(cards).toHaveCount(APPROVED + 2)
      await expect(page.getByRole('button', { name: 'Daha fazla göster' })).toHaveCount(0)
      expect(new Set(await cards.evaluateAll((els) => els.map((el) => el.getAttribute('data-id')))).size).toBe(APPROVED + 2)

      // Search in the tarif (alt text), inside the category.
      await page.getByRole('searchbox', { name: 'Fotoğraf ara' }).fill(word)
      await page.getByRole('button', { name: 'Ara', exact: true }).click()
      await expect(cards).toHaveCount(1)
      await expect(cards.first()).toContainText(`Bekleyen ${run} 2`)
      await page.getByRole('searchbox', { name: 'Fotoğraf ara' }).fill(`Kategorisiz ${run}`)
      await page.getByRole('button', { name: 'Ara', exact: true }).click()
      await expect(page.getByText(`“Kategorisiz ${run}” için fotoğraf bulunamadı.`)).toBeVisible()

      // Kategorisiz drops the category: the photo without one shows up for the same search (title).
      await pill('Kategorisiz').click()
      await expect(page.getByRole('combobox', { name: 'Kategori', exact: true })).toHaveValue('')
      await expect(cards).toHaveCount(1)
      await expect(cards.first()).toContainText(`Kategorisiz ${run}`)
      await expect(cards.first().locator('.galeri__badge')).toHaveText('Onayınızı bekliyor')

      // The card: Onayla first, then Sil (#286, decision 91), the rest under "Daha fazla"; Sil is not in the menu.
      const card = cards.first()
      await expect(card.getByRole('button', { name: 'Onayla' })).toBeVisible()
      await expect(card.getByRole('button', { name: /^Sil: / })).toBeVisible()
      await card.getByRole('button', { name: 'Daha fazla' }).click()
      const menu = page.locator('.galeri__menu:visible')
      await expect(menu.locator('.popup-button-list__button')).toHaveText(['Gizle', 'Düzenle', 'İndir'])
      await expect(menu.getByText(/Sil/)).toHaveCount(0)
      for (const box of await menu.locator('.popup-button-list__button').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height)))
        expect(box).toBeGreaterThanOrEqual(48)
      await audit(page)
      await card.getByRole('button', { name: 'Daha fazla' }).click()
      await expect(menu).toBeHidden()

      // Back to everything, then axe on the full grid.
      await page.getByRole('searchbox', { name: 'Fotoğraf ara' }).fill('')
      await page.getByRole('button', { name: 'Ara', exact: true }).click()
      await pill('Tümü').click()
      await expect(cards.first()).toBeVisible()
      await audit(page)
      // Evidence screenshots for the PR only on demand (UPDATE_SCREENSHOTS=1), from the top of the page.
      if (process.env.UPDATE_SCREENSHOTS) await page.evaluate(() => window.scrollTo(0, 0))
      if (process.env.UPDATE_SCREENSHOTS) await page.screenshot({ path: `docs/kolay-panel/screenshots/284/${device}.png`, fullPage: false })
      await page.context().close()
    })
})
