import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'
import { getPayload, type Payload } from 'payload'
import sharp from 'sharp'

import config from '../../src/payload.config.js'
import { login } from '../helpers/login'

// #384 (decision 104): the full Asistan screen. The fake agent (AI_FAKE_PROVIDER, src/ai/fake.ts agentScript) answers
// a suggestion with "Tamam." and reads "<kategori> fotoğraflarından ikisini sil" as listCategories → searchMedia →
// trashDocs, so the card, its "Geri al" and the restore card all come from the real tools and endpoints.
const run = Date.now()
const owner = { email: `asistan-owner-${run}@local.test`, password: `asistan-${run}`, name: 'E2E Sahip', role: 'admin' as const }
const editor = { email: `asistan-ed-${run}@local.test`, password: `asistan-${run}`, name: 'Ahmet Usta', role: 'editor' as const }
const cats: number[] = []
const photos: number[] = []
let editorId = 0

const trashed = async (payload: Payload, ids: number[]) =>
  Promise.all(ids.map(async (id) => Boolean((await payload.findByID({ collection: 'media', id, depth: 0, trash: true })).deletedAt)))

/** Saved when the answer's stream ends, a moment after the page shows it. */
const savedChats = (payload: Payload, title: string) => async () =>
  (await payload.find({ collection: 'agent-conversations', where: { and: [{ user: { equals: editorId } }, { title: { equals: title } }] }, depth: 0 })).docs.length

async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
}

test.describe('Asistan screen (#384)', () => {
  test.describe.configure({ mode: 'serial', timeout: 120_000 })

  test.beforeAll(async () => {
    const payload = await getPayload({ config })
    // Admin first: on an empty DB the first account becomes an admin whatever its role says.
    for (const data of [owner, editor]) {
      const u = await payload.create({ collection: 'users', data })
      if (data === editor) editorId = u.id
    }
  })

  test.afterAll(async () => {
    const payload = await getPayload({ config })
    await payload.delete({ collection: 'agent-conversations', where: { user: { equals: editorId } } })
    await payload.delete({ collection: 'media', where: { id: { in: photos } }, trash: true })
    await payload.delete({ collection: 'categories', where: { id: { in: cats } }, trash: true })
    await payload.delete({ collection: 'users', where: { email: { in: [owner.email, editor.email] } } })
  })

  test('the Asistan tab opens; a suggestion sends it; after a reload the chat is under Geçmiş', async ({ page }) => {
    const payload = await getPayload({ config })
    await page.setViewportSize({ width: 390, height: 844 })
    await login({ page, user: editor })
    await page.getByRole('navigation', { name: 'Ana menü' }).getByRole('link', { name: 'Asistan' }).click()
    await expect(page).toHaveURL(/\/admin\/asistan$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Asistan' })).toBeVisible()

    const pills = page.getByRole('list', { name: 'Öneriler' }).getByRole('button')
    await expect(pills).toHaveText(['Onay bekleyen fotoğrafları göster', "Bebek'teki işten proje yap", 'Kategorisiz fotoğrafları düzenle', 'Yeni bir rehber yazısı'])
    // Operate mode on a phone: every control ≥48px, text ≥18px, axe 0 critical/serious, no sideways scroll.
    for (const h of await page.locator('.kp-agent button, .kp-agent a, .kp-agent textarea').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height)))
      expect(h).toBeGreaterThanOrEqual(48)
    for (const size of await page.locator('.kp-agent p, .kp-agent li, .kp-agent button').evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).fontSize))))
      expect(size).toBeGreaterThanOrEqual(18)
    const { violations } = await new AxeBuilder({ page }).include('.kp-agent').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
    expect(violations.filter((v) => v.impact === 'critical' || v.impact === 'serious').map((v) => v.id)).toEqual([])
    await noSideScroll(page)

    await pills.first().click()
    await expect(page.locator('.kp-agent__msg--user')).toHaveText('Onay bekleyen fotoğrafları göster')
    await expect(page.locator('.kp-agent__text')).toHaveText('Tamam.')
    await expect(page.getByRole('list', { name: 'Öneriler' })).toHaveCount(0)
    // The ask box stays above the tab bar.
    const gap = await page.evaluate(() => document.querySelector('.kp-tabbar')!.getBoundingClientRect().top - document.querySelector('.kp-agent__ask')!.getBoundingClientRect().bottom)
    expect(gap).toBeGreaterThanOrEqual(0)
    await noSideScroll(page)

    await expect.poll(savedChats(payload, 'Onay bekleyen fotoğrafları göster')).toBe(1)
    await page.reload()
    await expect(page.locator('.kp-agent__msg')).toHaveCount(0)
    await page.getByRole('button', { name: 'Geçmiş' }).click()
    const past = page.getByRole('navigation', { name: 'Geçmiş sohbetler' }).getByRole('link', { name: /Onay bekleyen fotoğrafları göster/ })
    await expect(past).toBeVisible()
    await noSideScroll(page)
    await past.click()
    await expect(page.locator('.kp-agent__msg--user')).toHaveText('Onay bekleyen fotoğrafları göster')
    await expect(page.locator('.kp-agent__text')).toHaveText('Tamam.')
  })

  test('Evet → receipt → Geri al opens a restore card → Evet brings the photos back; a reopened chat keeps the receipts', async ({ page }) => {
    const payload = await getPayload({ config })
    const name = `Banyo${run}`
    const category = (await payload.create({ collection: 'categories', locale: 'tr', data: { name } })).id
    cats.push(category)
    const data = await sharp({ create: { width: 160, height: 120, channels: 3, background: { r: 110, g: 85, b: 60 } } }).jpeg().toBuffer()
    const ids: number[] = []
    for (const i of [1, 2, 3]) {
      const title = `${name} lavabo ${i}`
      const doc = await payload.create({
        collection: 'media',
        locale: 'tr',
        context: { skipAi: true },
        data: { title, category, status: 'approved', alt: `${title} tarifi` },
        file: { data, mimetype: 'image/jpeg', name: `${title.replace(/\s+/g, '-')}.jpg`, size: data.length },
      })
      ids.push(doc.id)
    }
    photos.push(...ids)

    await page.setViewportSize({ width: 390, height: 844 })
    await login({ page, user: editor })
    await page.goto('/admin/asistan')
    const ask = `${name} fotoğraflarından ikisini sil`
    await page.getByLabel('Ne yapmak istiyorsunuz?').fill(ask)
    await page.getByRole('button', { name: 'Gönder' }).click()

    await page.locator('.kp-agent__card').getByRole('button', { name: 'Evet, çöpe at' }).click()
    await expect(page.locator('.kp-agent__receipt').first()).toHaveText('2 fotoğraf çöp kutusuna taşındı')
    // Polled: the receipt can paint a moment before a read from this process sees the commit.
    await expect.poll(() => trashed(payload, ids)).toEqual([false, true, true])

    await page.getByRole('button', { name: 'Geri al' }).click()
    const restore = page.locator('.kp-agent__card')
    await expect(restore.getByRole('heading', { name: '2 fotoğraf geri yüklensin mi?' })).toBeVisible()
    await expect(restore.locator('.kp-agent__target-title')).toHaveText([`${name} lavabo 3`, `${name} lavabo 2`])
    // Nothing changes before its own "Evet".
    expect(await trashed(payload, ids)).toEqual([false, true, true])
    await noSideScroll(page)
    await restore.getByRole('button', { name: 'Evet, geri yükle' }).click()
    await expect(page.locator('.kp-agent__receipt').nth(1)).toHaveText('2 fotoğraf geri yüklendi')
    await expect.poll(() => trashed(payload, ids)).toEqual([false, false, false])

    // Reopened from Geçmiş: the trash card shows its receipt (as the server saw it), not a live "Evet".
    await expect.poll(savedChats(payload, ask)).toBe(1)
    await page.goto('/admin/asistan')
    await page.getByRole('button', { name: 'Geçmiş' }).click()
    await page.getByRole('navigation', { name: 'Geçmiş sohbetler' }).getByRole('link', { name: new RegExp(ask) }).click()
    await expect(page.locator('.kp-agent__receipt')).toHaveText('2 fotoğraf çöp kutusuna taşındı')
    await expect(page.getByRole('button', { name: 'Evet, çöpe at' })).toHaveCount(0)
  })
})
