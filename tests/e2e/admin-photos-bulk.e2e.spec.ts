import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'
import { getPayload } from 'payload'
import sharp from 'sharp'

import config from '../../src/payload.config.js'
import { login } from '../helpers/login'

// #285 (karar 77): Fotoğraflar's visible "Seç" → bulk Onayla / Kategori / Gizle, and "Tümünü onayla (N)" for the photos
// whose Turkish text and AI suggestion are ready, on phone and desktop.
const run = Date.now()
const owner = { email: `toplu-owner-${run}@local.test`, password: `toplu-${run}`, name: 'E2E Sahip', role: 'admin' as const }
const user = { email: `toplu-${run}@local.test`, password: `toplu-${run}`, name: 'E2E Toplu', role: 'editor' as const }
const SUGGESTION = { at: '2026-11-30T10:00:00.000Z' }
const cats: number[] = []

async function audit(page: Page) {
  const { violations } = await new AxeBuilder({ page }).include('.galeri').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
  const critical = violations.filter((v) => v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)
  expect(critical, 'axe critical violations on Fotoğraflar select mode').toEqual([])
}

test.describe('Fotoğraflar bulk actions (#285)', () => {
  test.describe.configure({ mode: 'serial', timeout: 240_000 })

  test.beforeAll(async () => {
    const payload = await getPayload({ config })
    await payload.create({ collection: 'users', data: owner })
    await payload.create({ collection: 'users', data: user })
  })

  test.afterAll(async () => {
    const payload = await getPayload({ config })
    await payload.delete({ collection: 'media', where: { category: { in: cats } } })
    await payload.delete({ collection: 'categories', where: { id: { in: cats } } })
    await payload.delete({ collection: 'users', where: { email: { in: [owner.email, user.email] } } })
  })

  for (const [device, viewport] of [
    ['phone', { width: 390, height: 844 }],
    ['desktop', { width: 1440, height: 900 }],
  ] as const)
    test(`Seç → bulk approve and category move, then Tümünü onayla, on ${device}`, async ({ browser }) => {
      const payload = await getPayload({ config })
      const from = `E2E Toplu ${device} ${run}`
      const to = `E2E Hedef ${device} ${run}`
      const fromId = (await payload.create({ collection: 'categories', locale: 'tr', data: { name: from } })).id
      const toId = (await payload.create({ collection: 'categories', locale: 'tr', data: { name: to } })).id
      cats.push(fromId, toId)
      const data = await sharp({ create: { width: 160, height: 120, channels: 3, background: { r: 120, g: 90, b: 60 } } }).jpeg().toBuffer()
      const make = (title: string, category: number, extra: Record<string, unknown>) =>
        payload.create({
          collection: 'media',
          locale: 'tr',
          context: { skipAi: true },
          data: { title, category, status: 'pending', ...extra },
          file: { data, mimetype: 'image/jpeg', name: `${title.replace(/\s+/g, '-')}.jpg`, size: data.length },
        })
      const [a, b, c] = ['A', 'B', 'C'].map((n) => `Hazır ${n} ${device} ${run}`) as [string, string, string]
      const noText = `Metinsiz ${device} ${run}`
      const typed = `Elle ${device} ${run}`
      const ids: Record<string, number> = {}
      for (const t of [a, b, c]) ids[t] = (await make(t, fromId, { alt: `${t} tarifi`, aiSuggestion: SUGGESTION })).id
      ids[noText] = (await make(noText, fromId, { aiSuggestion: SUGGESTION })).id
      ids[typed] = (await make(typed, toId, { alt: 'Elle yazılmış tarif' })).id
      const statusOf = async (t: string) => (await payload.findByID({ collection: 'media', id: ids[t]!, depth: 0 })).status
      const categoryOf = async (t: string) => (await payload.findByID({ collection: 'media', id: ids[t]!, depth: 0 })).category

      const page = await (await browser.newContext({ viewport })).newPage()
      await login({ page, user })
      await page.goto('/admin/galeri')
      const filter = page.getByRole('combobox', { name: 'Kategori', exact: true })
      await filter.selectOption({ label: from })
      await expect(page.locator('.galeri__card')).toHaveCount(4)

      // Select mode starts with the visible button; a tap toggles a photo instead of opening its editor.
      await page.getByRole('button', { name: 'Seç', exact: true }).click()
      const bar = page.getByRole('region', { name: 'Toplu işlem' })
      // Payload's drag-and-drop live region is a status too.
      const status = page.locator('.galeri__bulk-note[role="status"]')
      await expect(bar).toContainText('0 fotoğraf seçildi')
      await page.getByRole('button', { name: new RegExp(`^${a}, .*: seç$`) }).click()
      await page.getByRole('button', { name: new RegExp(`^${b}, .*: seç$`) }).click()
      await expect(page.getByRole('button', { name: new RegExp(`^${a}, .*: seç$`) })).toHaveAttribute('aria-pressed', 'true')
      await expect(bar).toContainText('2 fotoğraf seçildi')
      await expect(page.locator('.galeri__editor')).toHaveCount(0)

      // ≥48px everywhere in the bar (the brief asks 56), and no critical axe finding in select mode.
      for (const h of await bar.locator('button:visible').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height)))
        expect(h).toBeGreaterThanOrEqual(48)
      await audit(page)
      // Evidence screenshots for the PR only on demand (UPDATE_SCREENSHOTS=1).
      if (process.env.UPDATE_SCREENSHOTS) await page.screenshot({ path: `docs/kolay-panel/screenshots/285/${device}.png`, fullPage: false })

      // Kategori: inline on desktop, under "Diğer" on phones.
      if (device === 'phone') {
        await expect(bar.getByRole('button', { name: 'Gizle' })).toBeHidden()
        await bar.getByRole('button', { name: 'Diğer' }).click()
        await page.locator('.galeri__menu:visible').getByRole('button', { name: 'Kategoriye taşı' }).click()
      } else {
        await bar.getByRole('button', { name: 'Kategori', exact: true }).click()
      }
      await bar.getByRole('combobox', { name: 'Taşınacak kategori' }).selectOption({ label: to })
      await bar.getByRole('button', { name: 'Taşı', exact: true }).click()
      await expect(status).toContainText(`2 fotoğraf “${to}” kategorisine taşındı.`)
      await expect(bar).toContainText('0 fotoğraf seçildi')
      expect([await categoryOf(a), await categoryOf(b), await categoryOf(c)]).toEqual([toId, toId, fromId])

      // Bulk Onayla: the photo without Turkish text is skipped with its reason; the other is approved.
      await page.getByRole('button', { name: /^Tümünü seç/ }).click()
      await expect(bar).toContainText('4 fotoğraf seçildi')
      await page.getByRole('button', { name: new RegExp(`^${a}, .*: seç$`) }).click()
      await page.getByRole('button', { name: new RegExp(`^${b}, .*: seç$`) }).click()
      await bar.getByRole('button', { name: 'Onayla', exact: true }).click()
      await expect(status).toContainText('1 fotoğraf onaylandı. 1 fotoğraf atlandı:')
      await expect(status).toContainText(`${noText}: Onaylanan görselin Türkçe alt metni olmalı.`)
      expect([await statusOf(c), await statusOf(noText)]).toEqual(['approved', 'pending'])
      // The skipped photo stays selected so it can be fixed and retried.
      await expect(bar).toContainText('1 fotoğraf seçildi')
      await bar.getByRole('button', { name: 'Seçimi bitir' }).click()
      await expect(bar).toBeHidden()

      // Tümünü onayla on the target category: the two moved photos are ready; the hand-typed one waits for the AI.
      await filter.selectOption({ label: to })
      await expect(page.locator('.galeri__card')).toHaveCount(3)
      await page.getByRole('button', { name: 'Tümünü onayla (2)' }).click()
      const dialog = page.locator('.confirmation-modal')
      await expect(dialog).toContainText('2 fotoğraf onaylansın mı?')
      await expect(dialog.locator('.galeri__strip img')).toHaveCount(2)
      // The strip shows real thumbnails, not empty or broken images.
      await expect
        .poll(() => dialog.locator('.galeri__strip img').evaluateAll((els) => els.map((el) => (el as HTMLImageElement).naturalWidth > 0)))
        .toEqual([true, true])
      for (const h of await dialog.locator('button:visible').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height)))
        expect(h).toBeGreaterThanOrEqual(48)
      const { violations } = await new AxeBuilder({ page }).include('.confirmation-modal').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
      expect(violations.filter((v) => v.impact === 'critical').map((v) => v.id), 'axe critical violations on the Tümünü onayla card').toEqual([])
      await expect(dialog).toContainText(`${typed}: Yapay zekâ önerisi yok; kendi kartından onaylayın.`)
      await dialog.getByRole('button', { name: 'Evet, hepsini onayla' }).click()
      await expect(status).toContainText('2 fotoğraf onaylandı.')
      expect([await statusOf(a), await statusOf(b), await statusOf(typed)]).toEqual(['approved', 'approved', 'pending'])
      await expect(page.getByRole('button', { name: /^Tümünü onayla/ })).toHaveCount(0)
      await page.context().close()
    })
})
