import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { getPayload } from 'payload'
import sharp from 'sharp'

import config from '../../src/payload.config.js'
import { login } from '../helpers/login'

// #301 (karar 75, 91): Fotoğraflardan proje against the fake model (AI_FAKE_PROVIDER=1). Fotoğraflar "Seç" → four
// photos (one still pending) → "Bu fotoğraflardan proje" → narration → the run → questions, each skipped → check:
// the pending photo approved on the same screen → "Taslağı kaydet". No publish button in the wizard; the draft is
// published from its edit screen after the confirmation card, which links the photos to the project.
const run = Date.now()
const editor = { email: `pwiz-ed-${run}@local.test`, password: `pwiz-${run}`, name: 'Ahmet Usta', role: 'editor' as const }
const admin = { email: `pwiz-ad-${run}@local.test`, password: `pwiz-${run}`, name: 'E2E Project Admin', role: 'admin' as const }
const narration = "Beykoz'da 40 m² deck yaptık."
const cats: number[] = []

async function audit(page: Page, where: string) {
  const { violations } = await new AxeBuilder({ page }).include('.wizard').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
  const critical = violations.filter((v) => v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)
  expect(critical, `axe critical violations: ${where}`).toEqual([])
}

/** Every button, link, photo tile, input and choice in the wizard is at least 48px tall. */
async function tapTargets(page: Page) {
  const small = await page.locator('.wizard').evaluate((root) =>
    [...root.querySelectorAll('button, a.wizard__btn, .wizard__photo, .wizard__input, .galeri-sheet__choice')]
      .map((el) => [el.textContent?.trim().slice(0, 30) || el.className, el.getBoundingClientRect().height] as const)
      .filter(([, h]) => h > 0 && h < 48),
  )
  expect(small).toEqual([])
}

test.describe('project wizard (#301)', () => {
  test.describe.configure({ mode: 'serial', timeout: 240_000 })

  test.beforeAll(async () => {
    const payload = await getPayload({ config })
    // Admin first: on an empty DB the first account becomes an admin whatever its role says.
    for (const data of [admin, editor]) await payload.create({ collection: 'users', data })
  })

  test.afterAll(async () => {
    const payload = await getPayload({ config })
    const users = await payload.find({ collection: 'users', where: { email: { in: [editor.email, admin.email] } }, depth: 0 })
    const runs = await payload.find({ collection: 'ai-runs', where: { user: { in: users.docs.map((u) => u.id) } }, depth: 0, pagination: false })
    const projects = runs.docs.map((r) => r.resultRef?.split(':')[1]).filter(Boolean).map(Number)
    await payload.delete({ collection: 'ai-usage', where: { docRef: { in: runs.docs.map((r) => `ai-runs:${r.id}`) } } })
    await payload.delete({ collection: 'ai-runs', where: { id: { in: runs.docs.map((r) => r.id) } } })
    await payload.delete({ collection: 'media', where: { category: { in: cats } } })
    if (projects.length) await payload.delete({ collection: 'projects', where: { id: { in: projects } } })
    await payload.delete({ collection: 'categories', where: { id: { in: cats } } })
    await payload.delete({ collection: 'users', where: { email: { in: [editor.email, admin.email] } } })
  })

  for (const [device, viewport] of [
    ['phone', { width: 390, height: 844 }],
    ['desktop', { width: 1280, height: 900 }],
  ] as const)
    test(`editor on ${device}: 4 photos → draft project, skipped künye empty; publish only after "Evet", then media.project`, async ({ browser }) => {
      const payload = await getPayload({ config })
      const category = `E2E Proje ${device} ${run}`
      const catId = (await payload.create({ collection: 'categories', locale: 'tr', data: { name: category } })).id
      cats.push(catId)
      const data = await sharp({ create: { width: 320, height: 240, channels: 3, background: { r: 120, g: 90, b: 60 } } }).webp().toBuffer()
      const titles = ['A', 'B', 'C', 'D'].map((n) => `Deck ${n} ${device} ${run}`)
      const ids: number[] = []
      for (const [i, title] of titles.entries())
        ids.push(
          (
            await payload.create({
              collection: 'media',
              locale: 'tr',
              context: { skipAi: true },
              // Karar 91: an unapproved photo may be picked; the third one is still pending.
              data: { title, alt: `${title} tarifi`, category: catId, status: i === 2 ? 'pending' : 'approved' },
              file: { data, mimetype: 'image/webp', name: `${title.replace(/\s+/g, '-')}.webp`, size: data.length },
            })
          ).id,
        )

      const context = await browser.newContext({ viewport })
      const page = await context.newPage()
      await login({ page, user: editor })

      // Fotoğraflar: "Seç", the four photos, "Bu fotoğraflardan proje".
      await page.goto('/admin/galeri?durum=tumu')
      await page.getByRole('combobox', { name: 'Kategori', exact: true }).selectOption({ label: category })
      await expect(page.locator('.galeri__card')).toHaveCount(4)
      await page.getByRole('button', { name: 'Seç', exact: true }).click()
      for (const t of titles) await page.getByRole('button', { name: new RegExp(`^${t}, .*: seç$`) }).click()
      const bar = page.getByRole('region', { name: 'Toplu işlem' })
      await expect(bar).toContainText('4 fotoğraf seçildi')
      expect((await bar.getByRole('link', { name: 'Bu fotoğraflardan proje' }).boundingBox())!.height).toBeGreaterThanOrEqual(48)
      await bar.getByRole('link', { name: 'Bu fotoğraflardan proje' }).click()
      await expect(page).toHaveURL(/\/admin\/yeni-proje\?foto=[\d,]+$/)

      // Step 1: the photos are ticked; the narration is kept in localStorage across a reload.
      const wizard = page.locator('.wizard')
      await expect(wizard.getByText('Adım 1 / 3 · Anlatın')).toBeVisible()
      await expect(wizard.getByText('4 fotoğraf seçildi')).toBeVisible()
      await page.getByLabel('Anlatım').fill(narration)
      await page.reload()
      await expect(page.getByLabel('Anlatım')).toHaveValue(narration)
      await audit(page, 'step 1')
      await tapTargets(page)
      await page.getByRole('button', { name: 'Projeyi hazırla' }).click()
      await expect(page).toHaveURL(/\/admin\/yeni-proje\?run=\d+$/)
      const runId = Number(new URL(page.url()).searchParams.get('run'))

      // Step 2: the fake model's city, year and wood have no source in the narration; each is skipped.
      await expect(wizard.getByText('Adım 2 / 3 · Birkaç soru')).toBeVisible({ timeout: 90_000 })
      await expect(wizard).toContainText('İl “İstanbul” olarak yazılsın mı?')
      await audit(page, 'step 2')
      await tapTargets(page)
      const skips = wizard.getByRole('button', { name: 'Bilmiyorum / atla' })
      const asked = await skips.count()
      expect(asked).toBeGreaterThanOrEqual(2)
      for (let i = 0; i < asked; i++) await skips.first().click()
      await expect(wizard.getByRole('button', { name: 'Atlandı' })).toHaveCount(asked)
      await page.getByRole('button', { name: 'Devam' }).click()

      // Step 3: the künye with its source, the pending photo approved here, no publish button.
      await expect(wizard.getByText('Adım 3 / 3 · Kontrol edin')).toBeVisible()
      await expect(page.getByLabel('İlçe', { exact: true })).toHaveValue('Beykoz')
      await expect(wizard).toContainText('Anlatımda: «Beykoz\'da»')
      await expect(page.getByLabel('İl', { exact: true })).toHaveValue('')
      await expect(wizard.getByRole('button', { name: /Yayınla/ })).toHaveCount(0)
      await expect(wizard).not.toContainText('maliyeti')
      await expect(page.locator('.wizard__preview .pwiz__facts')).toContainText('Beykoz')
      await audit(page, 'check')
      await tapTargets(page)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width)

      await expect(wizard).toContainText('1 fotoğraf onay bekliyor')
      await page.getByRole('button', { name: 'Bunları onayla (1)' }).click()
      await expect(wizard).toContainText('1 fotoğraf onaylandı.')
      expect((await payload.findByID({ collection: 'media', id: ids[2]!, depth: 0 })).status).toBe('approved')

      await page.getByRole('button', { name: 'Taslağı kaydet' }).click()
      await expect(wizard.getByRole('heading', { name: 'Taslak kaydedildi — sitede görünmüyor' })).toBeVisible()
      const r = await payload.findByID({ collection: 'ai-runs', id: runId, depth: 0 })
      const projectId = Number(r.resultRef!.split(':')[1])
      const draft = await payload.findByID({ collection: 'projects', id: projectId, locale: 'tr', draft: true, depth: 0 })
      expect(draft._status).toBe('draft')
      expect(draft.district).toBe('Beykoz')
      expect(draft.city ?? null).toBeNull()
      expect(draft.year ?? null).toBeNull()
      expect(draft.gallery).toEqual(ids)
      const linked = async () => (await payload.find({ collection: 'media', where: { id: { in: ids } }, depth: 0, sort: 'id' })).docs.map((m) => m.project ?? null)
      expect(await linked()).toEqual([null, null, null, null])
      expect(await page.evaluate(() => localStorage.getItem('kp-yeni-proje'))).toBeNull()

      // "Formda aç" → the edit screen; the editor's publish asks first, "Vazgeç" publishes nothing.
      await page.getByRole('link', { name: 'Formda aç' }).click()
      await expect(page).toHaveURL(new RegExp(`/admin/collections/projects/${projectId}`))
      const publicCount = async () => (await payload.find({ collection: 'projects', where: { id: { equals: projectId } }, overrideAccess: false, depth: 0 })).totalDocs
      await page.getByRole('button', { name: 'Yayınla: TR' }).click()
      const card = page.getByRole('dialog').filter({ hasText: 'Yayınlansın mı?' })
      await card.getByRole('button', { name: 'Vazgeç' }).click()
      await expect(card).toBeHidden()
      expect(await publicCount()).toBe(0)
      await page.getByRole('button', { name: 'Yayınla: TR' }).click()
      // #380 (decision 98): the press goes through publishDoc's endpoint, not Payload's REST update.
      const published = page.waitForResponse((r) => r.url().includes(`/api/projects/${projectId}/publish?`) && r.request().method() === 'PATCH')
      await card.getByRole('button', { name: 'Evet, yayınla' }).click()
      expect((await published).status()).toBe(200)
      await expect.poll(publicCount, { timeout: 15_000 }).toBe(1)
      // The form takes the answer as Payload's own: nothing left to publish.
      await expect(page.getByRole('button', { name: 'Yayınla: TR' })).toBeDisabled()
      await expect.poll(linked, { timeout: 15_000 }).toEqual([projectId, projectId, projectId, projectId])
      await context.close()
    })
})
