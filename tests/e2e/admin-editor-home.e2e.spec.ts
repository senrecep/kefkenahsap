import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { login } from '../helpers/login'

// #291: the editor home's big cards. Each visible card opens its screen; cards whose screen is not built yet are absent.
const run = Date.now()
const editor = { email: `home-ed-${run}@local.test`, password: `home-${run}`, name: 'Ahmet Usta', role: 'editor' as const }
const admin = { email: `home-ad-${run}@local.test`, password: `home-${run}`, name: 'E2E Home Admin', role: 'admin' as const }
const newLead = `Yeni Talep ${run}`
const oldLead = `Eski Talep ${run}`
const leadIds: number[] = []
// The one card list (src/components/admin/kolay/home.ts order); the row-count check derives from it.
const CARDS = ['Fotoğraf ekle', 'Onay bekleyenler', 'Yeni talepler', 'Hazırlanamayanlar', 'Yeni yazı', 'Fotoğraflardan proje', 'Kategori metni', 'Hazırlananlar', 'Çöp kutusu']

async function audit(page: Page) {
  const { violations } = await new AxeBuilder({ page }).include('.editor-home').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
  const critical = violations.filter((v) => v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)
  expect(critical, 'axe critical violations on the editor home').toEqual([])
}

test.describe('editor home (#291)', () => {
  test.beforeAll(async () => {
    const payload = await getPayload({ config })
    // Admin first: on an empty DB the first account becomes an admin whatever its role says.
    for (const data of [admin, editor]) await payload.create({ collection: 'users', data })
    for (const [name, status] of [[newLead, 'new'], [oldLead, 'contacted']] as const)
      leadIds.push((await payload.create({ collection: 'leads', data: { name, phone: '905321112233', consentKvkk: true, status } })).id)
  })

  test.afterAll(async () => {
    const payload = await getPayload({ config })
    await payload.delete({ collection: 'leads', where: { id: { in: leadIds } } })
    await payload.delete({ collection: 'users', where: { email: { in: [editor.email, admin.email] } } })
  })

  for (const width of [360, 1440])
    test(`editor at ${width}: greeting, every card ≥96px, each opens its screen`, async ({ browser }) => {
      const page = await (await browser.newContext({ viewport: { width, height: 800 } })).newPage()
      await login({ page, user: editor })

      const home = page.locator('.editor-home')
      await expect(home.getByRole('heading', { name: 'Merhaba, Ahmet' })).toBeVisible()
      await expect(home.locator('.editor-home__label')).toHaveText(CARDS)
      // Yeni yazı came with #297, Fotoğraflardan proje with #301, Kategori metni with #302, Hazırlananlar with #296, Çöp
      // kutusu with #292; the assistant box (#310) waits.
      await expect(page.getByPlaceholder('Ne yapmak istiyorsunuz?')).toHaveCount(0)
      // The editor sees no budget line below 80% (the test DB spends nothing).
      await expect(home.locator('.editor-home__budget')).toHaveCount(0)

      const boxes = await home.locator('.editor-home__card').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect))
      for (const b of boxes) expect(b.height).toBeGreaterThanOrEqual(96)
      // 2 per row on a phone, 4 in a row from 1024px.
      expect(new Set(boxes.map((b) => Math.round(b.top))).size).toBe(Math.ceil(CARDS.length / (width < 1024 ? 2 : 4)))
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await audit(page)

      const pill = (name: string) => page.getByRole('group', { name: 'Duruma göre göster' }).getByRole('button', { name: new RegExp(`^${name}`) })
      const open = async (name: RegExp) => {
        await page.goto('/admin')
        await home.getByRole('link', { name }).click()
      }

      await open(/^Fotoğraf ekle/)
      await expect(page).toHaveURL(/\/admin\/galeri$/)
      // The upload control, or (on a DB with no category yet) the note that leads to it.
      await expect(page.locator('.galeri__add, .galeri__note').first()).toBeVisible()

      for (const card of [/^Onay bekleyenler/, /^Hazırlanamayanlar/]) {
        await open(card)
        await expect(page).toHaveURL(/\/admin\/galeri\?durum=onay-bekleyen$/)
        await expect(pill('Onay bekleyen')).toHaveAttribute('aria-pressed', 'true')
      }

      await open(/^Yeni yazı/)
      await expect(page).toHaveURL(/\/admin\/yeni-yazi$/)
      await expect(page.getByRole('heading', { name: 'Yeni yazı', level: 1 })).toBeVisible()

      await open(/^Fotoğraflardan proje/)
      await expect(page).toHaveURL(/\/admin\/yeni-proje$/)
      await expect(page.getByRole('heading', { name: 'Fotoğraflardan proje', level: 1 })).toBeVisible()

      await open(/^Kategori metni/)
      await expect(page).toHaveURL(/\/admin\/kategori-metni$/)
      await expect(page.getByRole('heading', { name: 'Kategori metni', level: 1 })).toBeVisible()

      await open(/^Hazırlananlar/)
      await expect(page).toHaveURL(/\/admin\/hazirlananlar$/)
      await expect(page.getByRole('heading', { name: 'Hazırlananlar', level: 1 })).toBeVisible()

      await open(/^Yeni talepler/)
      await expect(page).toHaveURL(/\/admin\/collections\/leads\?/)
      await expect(page.getByRole('link', { name: newLead })).toBeVisible()
      await expect(page.getByRole('link', { name: oldLead })).toHaveCount(0)

      await open(/^Çöp kutusu/)
      await expect(page).toHaveURL(/\/admin\/cop-kutusu$/)
      await expect(page.getByRole('heading', { name: 'Çöp kutusu', level: 1 })).toBeVisible()
    })

  test('admin sees the same cards', async ({ page }) => {
    await login({ page, user: admin })
    await expect(page.locator('.editor-home .editor-home__label')).toHaveText(CARDS)
  })
})
