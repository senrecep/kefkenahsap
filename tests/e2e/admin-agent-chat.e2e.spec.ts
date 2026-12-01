import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'
import { getPayload, type Payload } from 'payload'
import sharp from 'sharp'

import config from '../../src/payload.config.js'
import { login } from '../helpers/login'

// #310 (decision 79): the editor home's assistant. The fake agent (AI_FAKE_PROVIDER, src/ai/fake.ts agentScript) reads
// "<kategori> fotoğraflarından ikisini sil" as listCategories → searchMedia → trashDocs, so the card comes from the
// real tools and the real confirm endpoint.
const run = Date.now()
const owner = { email: `agent-owner-${run}@local.test`, password: `agent-${run}`, name: 'E2E Sahip', role: 'admin' as const }
const editor = { email: `agent-ed-${run}@local.test`, password: `agent-${run}`, name: 'Ahmet Usta', role: 'editor' as const }
const cats: number[] = []
const photos: number[] = []

async function setup(payload: Payload, label: string) {
  // A name no other category starts with, so the script picks this one.
  const name = `Mutfak${label}${run}`
  const category = (await payload.create({ collection: 'categories', locale: 'tr', data: { name } })).id
  cats.push(category)
  const data = await sharp({ create: { width: 160, height: 120, channels: 3, background: { r: 110, g: 85, b: 60 } } }).jpeg().toBuffer()
  const ids: number[] = []
  // Oldest first: searchMedia lists newest first, so "ikisini" takes the last two.
  for (const i of [1, 2, 3]) {
    const title = `${name} tezgâh ${i}`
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
  return { ask: `${name} fotoğraflarından ikisini sil`, ids, name }
}

const trashed = async (payload: Payload, ids: number[]) =>
  Promise.all(ids.map(async (id) => Boolean((await payload.findByID({ collection: 'media', id, depth: 0, trash: true })).deletedAt)))

async function ask(page: Page, text: string) {
  await page.getByLabel('Ne yapmak istiyorsunuz?').fill(text)
  await page.getByRole('button', { name: 'Gönder' }).click()
}

test.describe('editor home assistant (#310)', () => {
  test.describe.configure({ mode: 'serial', timeout: 120_000 })

  test.beforeAll(async () => {
    const payload = await getPayload({ config })
    // Admin first: on an empty DB the first account becomes an admin whatever its role says.
    for (const data of [owner, editor]) await payload.create({ collection: 'users', data })
  })

  test.afterAll(async () => {
    const payload = await getPayload({ config })
    await payload.delete({ collection: 'media', where: { id: { in: photos } }, trash: true })
    await payload.delete({ collection: 'categories', where: { id: { in: cats } }, trash: true })
    await payload.delete({ collection: 'users', where: { email: { in: [owner.email, editor.email] } } })
  })

  test('"Mutfak fotoğraflarından ikisini sil" → card → Evet → in the trash', async ({ page }) => {
    const payload = await getPayload({ config })
    const { ask: text, ids, name } = await setup(payload, 'Evet')
    await page.setViewportSize({ width: 360, height: 800 })
    await login({ page, user: editor })
    await ask(page, text)

    const card = page.locator('.kp-agent__card')
    await expect(card.getByRole('heading', { name: '2 fotoğraf çöp kutusuna taşınsın mı?' })).toBeVisible()
    // The server's targets: the two newest photos, each with its thumbnail and title; the oldest is not on the card.
    await expect(card.locator('.kp-agent__target-title')).toHaveText([`${name} tezgâh 3`, `${name} tezgâh 2`])
    await expect(card.locator('.kp-agent__target img')).toHaveCount(2)
    await expect(card.getByText('Çöp kutusuna gider, 7 gün içinde geri alabilirsiniz.')).toBeVisible()

    // axe 0 critical on the box with the card open; every control ≥48px; no sideways scroll on a phone.
    const { violations } = await new AxeBuilder({ page }).include('.kp-agent').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
    expect(violations.filter((v) => v.impact === 'critical').map((v) => v.id)).toEqual([])
    for (const h of await page.locator('.kp-agent button, .kp-agent textarea').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height)))
      expect(h).toBeGreaterThanOrEqual(48)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
    // Admin text base is 18px, meta lines included; only the "Asistan yazıyor…"/receipt status speaks, not the whole log.
    for (const size of await page.locator('.kp-agent p, .kp-agent li').evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).fontSize))))
      expect(size).toBeGreaterThanOrEqual(18)
    await expect(page.locator('.kp-agent [aria-live]:not([role])')).toHaveCount(0)

    expect(await trashed(payload, ids)).toEqual([false, false, false])
    await card.getByRole('button', { name: 'Evet, çöpe at' }).click()
    await expect(page.locator('.kp-agent__receipt')).toHaveText('2 fotoğraf çöp kutusuna taşındı')
    expect(await trashed(payload, ids)).toEqual([false, true, true])

    // Fotoğraflar' Çöp kutusu shows them.
    await page.goto('/admin/galeri?durum=cop')
    await expect(page.getByText(`${name} tezgâh 3`, { exact: true })).toBeVisible()
    await expect(page.getByText(`${name} tezgâh 2`, { exact: true })).toBeVisible()
  })

  test('Vazgeç changes nothing; an expired card goes passive and "Tekrar sor" opens a new card', async ({ page }) => {
    const payload = await getPayload({ config })
    const { ask: text, ids } = await setup(payload, 'Vazgec')
    await page.clock.install()
    await login({ page, user: editor })
    await ask(page, text)

    const first = page.locator('.kp-agent__card').first()
    await expect(first.getByRole('button', { name: 'Evet, çöpe at' })).toBeVisible()
    await first.getByRole('button', { name: 'Vazgeç' }).click()
    await expect(page.locator('.kp-agent__receipt')).toHaveText('Vazgeçildi')
    await expect(page.locator('.kp-agent__card')).toHaveCount(0)
    expect(await trashed(payload, ids)).toEqual([false, false, false])

    await ask(page, text)
    const card = page.locator('.kp-agent__card')
    await expect(card.getByRole('button', { name: 'Evet, çöpe at' })).toBeVisible()
    const oldId = await card.getAttribute('data-card')
    // 10 minutes on the page's clock: the card times itself from its arrival.
    await page.clock.fastForward('10:01')
    await expect(card.getByText('Onayın süresi doldu; hiçbir şey değişmedi.')).toBeVisible()
    await expect(card.getByRole('button', { name: 'Evet, çöpe at' })).toHaveCount(0)
    await card.getByRole('button', { name: 'Tekrar sor' }).click()

    const fresh = page.locator('.kp-agent__card:not(.kp-agent__card--passive)')
    await expect(fresh.getByRole('button', { name: 'Evet, çöpe at' })).toBeVisible()
    expect(await fresh.getAttribute('data-card')).not.toBe(oldId)
    expect(await trashed(payload, ids)).toEqual([false, false, false])
  })
})
