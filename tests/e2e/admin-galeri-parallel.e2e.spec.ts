import { expect, test } from '@playwright/test'
import { getPayload } from 'payload'
import sharp from 'sharp'

import config from '../../src/payload.config.js'
import { login } from '../helpers/login'

// #288: Fotoğraflar sends several uploads at once and shows the batch's total progress.
test('Fotoğraflar: six photos upload in parallel, progress reaches 100%, all six are listed', async ({ page }) => {
  test.setTimeout(180_000)
  const payload = await getPayload({ config })
  const run = Date.now()
  const user = { email: `paralel-${run}@local.test`, password: `paralel-${run}`, name: 'E2E Paralel', role: 'editor' as const }
  await payload.create({ collection: 'users', data: user })
  const cat = await payload.create({ collection: 'categories', locale: 'tr', data: { name: `E2E Paralel ${run}` } })
  // Phones name every photo alike: two of the six share a name.
  const names = ['image', 'image', 'bir', 'iki', 'uc', 'dort'].map((n) => `${n}-${run}.jpg`)
  const files = await Promise.all(
    names.map(async (name, i) => ({
      name,
      mimeType: 'image/jpeg',
      buffer: await sharp({ create: { width: 1200, height: 900, channels: 3, background: { r: 40 * i, g: 90, b: 60 } } }).jpeg().toBuffer(),
    })),
  )
  try {
    await login({ page, user })
    await page.goto('/admin/galeri')
    await page.getByRole('combobox', { name: 'Kategori', exact: true }).selectOption({ label: `E2E Paralel ${run}` })
    await page.getByRole('group', { name: 'Duruma göre göster' }).getByRole('button', { name: /^Tümü/ }).click()
    await expect(page.getByText('Bu kategoride henüz fotoğraf yok.')).toBeVisible()

    await page.locator('.galeri__add input[type="file"]').setInputFiles(files)
    await expect(page.getByText(/^Yükleniyor… \d\/6$/)).toBeVisible()
    await expect(page.getByText('6 fotoğraf yüklendi.')).toBeVisible({ timeout: 120_000 })
    const progress = page.locator('.galeri__progress')
    await expect(progress).toHaveAttribute('value', '6')
    await expect(progress).toHaveAttribute('max', '6')
    await expect(page.locator('.galeri__card')).toHaveCount(6)

    const { docs } = await payload.find({ collection: 'media', where: { category: { equals: cat.id } }, pagination: false, depth: 0 })
    expect(docs).toHaveLength(6)
    expect(new Set(docs.map((d) => d.filename)).size).toBe(6)
    expect(new Set(docs.map((d) => d._media_media_order)).size).toBe(6)
    // Every finished upload took its name off the stored list.
    expect(await page.evaluate(() => localStorage.getItem('galeri.yuklenmeyen'))).toBeNull()

    // A screen closed mid-run: the names it had not finished come back after a reload, until dismissed.
    await page.evaluate(() => localStorage.setItem('galeri.yuklenmeyen', '["yarim.jpg"]'))
    await page.reload()
    const notice = page.getByText(/Sayfa kapandığında şu fotoğrafların yüklenmesi bitmemişti: yarim\.jpg/)
    await expect(notice).toBeVisible()
    await page.getByRole('button', { name: 'Listeyi kapat' }).click()
    await expect(notice).toBeHidden()
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Fotoğraflar' })).toBeVisible()
    await expect(notice).toBeHidden()
    expect(await page.evaluate(() => localStorage.getItem('galeri.yuklenmeyen'))).toBeNull()
  } finally {
    await payload.delete({ collection: 'media', where: { category: { equals: cat.id } } })
    await payload.delete({ collection: 'categories', id: cat.id })
    await payload.delete({ collection: 'users', where: { email: { equals: user.email } } })
  }
})
