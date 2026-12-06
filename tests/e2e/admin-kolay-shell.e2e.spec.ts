import { expect, test } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { login } from '../helpers/login'

// #273: the editor's phone bottom bar (surface brief §1) and the always-light theme.
const run = Date.now()
const editor = { email: `shell-ed-${run}@local.test`, password: `shell-${run}`, name: 'E2E Shell', role: 'editor' as const }
const admin = { email: `shell-ad-${run}@local.test`, password: `shell-${run}`, name: 'E2E Shell Admin', role: 'admin' as const }

test.describe('admin Kolay shell', () => {
  test.beforeAll(async () => {
    const payload = await getPayload({ config })
    // Admin first: on an empty DB the first account becomes an admin whatever its role says.
    for (const data of [admin, editor]) await payload.create({ collection: 'users', data })
  })

  test.afterAll(async () => {
    const payload = await getPayload({ config })
    await payload.delete({ collection: 'users', where: { email: { in: [editor.email, admin.email] } } })
  })

  test('editor on a phone: five tabs, Ekle opens three rows, targets ≥56px, light under a dark device', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 360, height: 740 }, colorScheme: 'dark' })
    const page = await context.newPage()
    await login({ page, user: editor })
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('light')

    const bar = page.getByRole('navigation', { name: 'Ana menü' })
    await expect(bar).toBeVisible()
    await expect(bar.locator('.kp-tabbar__cell')).toHaveText(['Ana sayfa', 'Fotoğraflar', 'Ekle', 'Asistan', 'Talepler'])
    await expect(bar.getByRole('link', { name: 'Ana sayfa' })).toHaveAttribute('aria-current', 'page')
    for (const box of await bar.locator('.kp-tabbar__cell').evaluateAll((els) => els.map((e) => e.getBoundingClientRect())))
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(56)
    // The bar never covers the end of the page: scrolled to the bottom, the content ends above the bar.
    const clearance = await page.evaluate(() => {
      window.scrollTo(0, document.scrollingElement!.scrollHeight)
      const contentEnd = Math.max(...[...document.querySelectorAll('.template-default__wrap *')].map((e) => e.getBoundingClientRect().bottom))
      return document.querySelector('.kp-tabbar')!.getBoundingClientRect().top - contentEnd
    })
    expect(clearance).toBeGreaterThanOrEqual(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)

    // The nav drawer (everything else) is not covered: the bar steps aside while it is open.
    await page.locator('.app-header__mobile-nav-toggler').click()
    const logOut = page.locator('.nav__log-out')
    await expect(logOut).toBeVisible()
    await expect(bar).toBeHidden()
    await logOut.scrollIntoViewIfNeeded()
    // What sits on top of log-out's centre (the drawer slides in, so poll).
    await expect
      .poll(() =>
        logOut.evaluate((el) => {
          const r = el.getBoundingClientRect()
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
          return el.contains(hit) ? 'log-out' : (hit?.outerHTML.slice(0, 80) ?? 'nothing')
        }),
      )
      .toBe('log-out')
    await page.locator('.nav__mobile-close').click()
    await expect(bar).toBeVisible()

    await bar.getByRole('button', { name: 'Ekle' }).click()
    const sheet = page.getByRole('dialog', { name: 'Ne eklemek istiyorsunuz?' })
    await expect(sheet.getByRole('link')).toHaveText(['Fotoğraf ekle', 'Yeni proje', 'Yeni yazı'])
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()

    // Keyboard, not a tap: under `bun dev` Next's dev-tools badge sits over the bar's start cells (not in a build).
    await bar.getByRole('link', { name: 'Fotoğraflar' }).press('Enter')
    await page.waitForURL('**/admin/galeri')
    await expect(bar.getByRole('link', { name: 'Fotoğraflar' })).toHaveAttribute('aria-current', 'page')
    await context.close()
  })

  test('form fields: labels at the 18px base, input edges at 3:1', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 360, height: 740 } })
    const page = await context.newPage()
    await login({ page, user: editor })
    await page.goto('/admin/collections/projects/create')
    const label = page.locator('label.field-label').first()
    await expect(label).toBeVisible()
    expect(await label.evaluate((el) => getComputedStyle(el).fontSize)).toBe('18px')
    // --kp-field-line #8a877f = rgb(138, 135, 127): 3.6:1 on the white field.
    const input = page.locator('.field-type.text input').first()
    expect(await input.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe('rgb(138, 135, 127)')
    await context.close()
  })

  test('editor on a desktop and the admin anywhere: no bar', async ({ browser }) => {
    for (const [user, width] of [
      [editor, 1280],
      [admin, 360],
    ] as const) {
      const context = await browser.newContext({ viewport: { width, height: 800 } })
      const page = await context.newPage()
      await login({ page, user })
      await expect(page.locator('.kp-tabbar')).toBeHidden()
      await context.close()
    }
  })
})
