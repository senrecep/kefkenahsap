import { expect, test, type Page } from '@playwright/test'
import { getPayload } from 'payload'
import sharp from 'sharp'

import config from '../../src/payload.config.js'
import { login } from '../helpers/login'

// #287: a card that says "Yapay zekâ hazırlıyor" re-reads its state (GET /api/media/ai-status) every 5 s and turns into
// "Onayınızı bekliyor" without a page reload once the (fake) model has answered. Nothing waiting → no polling at all.
const POLL_MS = 5_000

/** Every ai-status request the page sends from now on. */
function statusRequests(page: Page): string[] {
  const urls: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/media/ai-status')) urls.push(r.url())
  })
  return urls
}

test('Galeri: an upload turns "Onayınızı bekliyor" without a reload, then polling stops', async ({ page }) => {
  test.setTimeout(150_000)
  const payload = await getPayload({ config })
  const run = Date.now()
  const user = { email: `galeri-poll-${run}@local.test`, password: `galeri-poll-${run}`, name: 'E2E Poll', role: 'editor' as const }
  await payload.create({ collection: 'users', data: user })
  const cat = await payload.create({ collection: 'categories', locale: 'tr', data: { name: `E2E Poll ${run}` } })
  const photo = await sharp({ create: { width: 1200, height: 900, channels: 3, background: { r: 150, g: 110, b: 70 } } }).jpeg().toBuffer()
  try {
    await login({ page, user })
    await page.goto('/admin/galeri')
    // The grid filter (and with it the upload target) on this test's own category: no other photo is on screen.
    await page.getByRole('combobox', { name: 'Kategori', exact: true }).selectOption({ label: `E2E Poll ${run}` })
    await page.getByRole('group', { name: 'Duruma göre göster' }).getByRole('button', { name: /^Tümü/ }).click()
    await expect(page.getByText('Bu kategoride henüz fotoğraf yok.')).toBeVisible()
    const requests = statusRequests(page)

    await page.locator('.galeri__add input[type="file"]').setInputFiles({ name: `canli-${run}.jpg`, mimeType: 'image/jpeg', buffer: photo })
    const card = page.locator('.galeri__card')
    await expect(card).toHaveCount(1, { timeout: 60_000 })
    // A marker on window survives only if the page is never reloaded.
    await page.evaluate(() => Object.assign(window, { __noReload: true }))
    await expect(card.locator('.galeri__badge')).toHaveText('Onayınızı bekliyor', { timeout: 60_000 })
    expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true)
    expect(requests.length).toBeGreaterThan(0)
    // The AI's text is on the card, and the change was announced once for screen readers.
    await expect(card.locator('.galeri__alt')).toHaveText('Havuz kenarında açık renkli ahşap deck zemin')
    await expect(page.getByRole('status').filter({ hasText: 'yapay zekâ önerisi hazır' })).toHaveText(/onayınızı bekliyor\.$/)

    // Nothing waits any more: over two poll intervals not one more status request.
    const settled = requests.length
    await page.waitForTimeout(2 * POLL_MS + 1_000)
    expect(requests.length).toBe(settled)
  } finally {
    await payload.delete({ collection: 'media', where: { category: { equals: cat.id } } })
    await payload.delete({ collection: 'categories', id: cat.id })
    await payload.delete({ collection: 'users', where: { email: { equals: user.email } } })
  }
})

test('Galeri: with no card waiting for the AI the page sends no status request', async ({ page }) => {
  test.setTimeout(90_000)
  const payload = await getPayload({ config })
  const run = Date.now()
  const user = { email: `galeri-idle-${run}@local.test`, password: `galeri-idle-${run}`, name: 'E2E Idle', role: 'editor' as const }
  await payload.create({ collection: 'users', data: user })
  const cat = await payload.create({ collection: 'categories', locale: 'tr', data: { name: `E2E Idle ${run}` } })
  const data = await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 90, g: 120, b: 80 } } }).jpeg().toBuffer()
  await payload.create({
    collection: 'media',
    locale: 'tr',
    context: { skipAi: true },
    data: { category: cat.id, status: 'pending', title: `Bekleyen ${run}`, alt: 'Ahşap pergola' },
    file: { name: `idle-${run}.jpg`, mimetype: 'image/jpeg', size: data.length, data },
  })
  try {
    await login({ page, user })
    await page.goto('/admin/galeri')
    await page.getByRole('combobox', { name: 'Kategori', exact: true }).selectOption({ label: `E2E Idle ${run}` })
    await page.getByRole('group', { name: 'Duruma göre göster' }).getByRole('button', { name: /^Tümü/ }).click()
    await expect(page.locator('.galeri__card .galeri__badge')).toHaveText('Onayınızı bekliyor')
    // From here on (photos other tests left behind may have been waiting on the opening view).
    const requests = statusRequests(page)
    await page.waitForTimeout(2 * POLL_MS + 1_000)
    expect(requests).toEqual([])
  } finally {
    await payload.delete({ collection: 'media', where: { category: { equals: cat.id } } })
    await payload.delete({ collection: 'categories', id: cat.id })
    await payload.delete({ collection: 'users', where: { email: { equals: user.email } } })
  }
})
