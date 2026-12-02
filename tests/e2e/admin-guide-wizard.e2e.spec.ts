import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { getPayload } from 'payload'
import sharp from 'sharp'

import { bodyPhotoIds } from '../../src/ai/wizard/review.js'
import config from '../../src/payload.config.js'
import { login } from '../helpers/login'

// #297 (karar 74, 91): the guide wizard against the fake model (AI_FAKE_PROVIDER=1). Topic and notes → a photo → the
// run → preview with the suggested photo and cover ticked one by one → "Taslağı kaydet". No publish button in the
// wizard; the saved draft is published from its edit screen, only after the confirmation card.
const run = Date.now()
const editor = { email: `wiz-ed-${run}@local.test`, password: `wiz-${run}`, name: 'Ahmet Usta', role: 'editor' as const }
const admin = { email: `wiz-ad-${run}@local.test`, password: `wiz-${run}`, name: 'E2E Wizard Admin', role: 'admin' as const }
const topic = `Deck bakımı sihirbaz ${run}`
const alt = `Bahçede iroko deck ${run}`
let photoId: number

async function audit(page: Page, where: string) {
  const { violations } = await new AxeBuilder({ page }).include('.wizard').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
  const critical = violations.filter((v) => v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)
  expect(critical, `axe critical violations: ${where}`).toEqual([])
}

/** Every button, link and checkbox tile in the wizard is at least 48px tall. */
async function tapTargets(page: Page) {
  const small = await page.locator('.wizard').evaluate((root) =>
    [...root.querySelectorAll('button, a.wizard__btn, .wizard__photo, .wizard__input')]
      .map((el) => [el.textContent?.trim().slice(0, 30) || el.className, el.getBoundingClientRect().height] as const)
      .filter(([, h]) => h > 0 && h < 48),
  )
  expect(small).toEqual([])
}

test.describe('guide wizard (#297)', () => {
  test.beforeAll(async () => {
    const payload = await getPayload({ config })
    // Admin first: on an empty DB the first account becomes an admin whatever its role says.
    for (const data of [admin, editor]) await payload.create({ collection: 'users', data })
    const buf = await sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 120, g: 90, b: 50 } } }).webp().toBuffer()
    const m = await payload.create({ collection: 'media', data: {}, file: { data: buf, mimetype: 'image/webp', name: `wizard-${run}.webp`, size: buf.length }, context: { skipAi: true } })
    await payload.update({ collection: 'media', id: m.id, locale: 'tr', data: { status: 'approved', title: `Iroko deck ${run}`, alt }, context: { skipAi: true } })
    photoId = m.id
  })

  test.afterAll(async () => {
    const payload = await getPayload({ config })
    const users = await payload.find({ collection: 'users', where: { email: { in: [editor.email, admin.email] } }, depth: 0 })
    const runs = await payload.find({ collection: 'ai-runs', where: { user: { in: users.docs.map((u) => u.id) } }, depth: 0, pagination: false })
    const guides = runs.docs.map((r) => r.resultRef?.split(':')[1]).filter(Boolean).map(Number)
    await payload.delete({ collection: 'ai-usage', where: { docRef: { in: runs.docs.map((r) => `ai-runs:${r.id}`) } } })
    await payload.delete({ collection: 'ai-runs', where: { id: { in: runs.docs.map((r) => r.id) } } })
    if (guides.length) await payload.delete({ collection: 'guides', where: { id: { in: guides } } })
    await payload.delete({ collection: 'media', id: photoId }).catch(() => {})
    await payload.delete({ collection: 'users', where: { email: { in: [editor.email, admin.email] } } })
  })

  for (const width of [360, 1280])
    test(`editor at ${width}: topic → photo → preview → unticked photo is not in the saved draft; publish only after "Evet"`, async ({ browser }) => {
      test.setTimeout(150_000)
      const payload = await getPayload({ config })
      const context = await browser.newContext({ viewport: { width, height: 800 } })
      const page = await context.newPage()
      await login({ page, user: editor })
      await page.goto('/admin/yeni-yazi')
      const wizard = page.locator('.wizard')
      await expect(wizard.getByText('Adım 1 / 3 · Anlatın')).toBeVisible()

      // Step 1, kept in localStorage: a reload loses nothing.
      await page.getByLabel('Konu').fill(`${topic} ${width}`)
      await page.getByLabel('Bildikleriniz (isteğe bağlı)').fill('Yılda bir yağlanır\nÖnce yıkanır')
      await page.reload()
      await expect(page.getByLabel('Konu')).toHaveValue(`${topic} ${width}`)
      await expect(page.getByLabel('Bildikleriniz (isteğe bağlı)')).toHaveValue('Yılda bir yağlanır\nÖnce yıkanır')
      await audit(page, 'step 1')
      await tapTargets(page)
      await page.getByRole('button', { name: 'Devam' }).click()

      // Step 2: the photo, then the run.
      await expect(wizard.getByText('Adım 2 / 3 · Fotoğraflar')).toBeVisible()
      await page.getByRole('checkbox', { name: alt }).check()
      await expect(wizard.getByText('1 fotoğraf seçildi')).toBeVisible()
      await audit(page, 'step 2')
      await page.getByRole('button', { name: 'Yazıyı hazırla' }).click()
      await expect(page).toHaveURL(/\/admin\/yeni-yazi\?run=\d+$/)
      const runId = Number(new URL(page.url()).searchParams.get('run'))

      // The fake model answers in the background job; polling refreshes into the preview.
      await expect(wizard.getByText('Adım 3 / 3 · Kontrol edin')).toBeVisible({ timeout: 90_000 })
      await expect(page.locator('.wizard__preview h1')).toHaveText(`${topic} ${width}`)
      await expect(page.locator('.wizard__preview')).toContainText('Yılda bir yağlanır')
      // Karar 91: no publish button in the wizard. PLAN §15.3: no cost line for an editor under 80% of the budget.
      await expect(wizard.getByRole('button', { name: /Yayınla/ })).toHaveCount(0)
      await expect(wizard).not.toContainText('maliyeti')
      await audit(page, 'preview')
      await tapTargets(page)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)

      // The cover and the body photo are ticked separately; unticking the body photo takes it out of the preview.
      const inBody = page.getByRole('checkbox', { name: `Yazının içinde: ${alt}` })
      await expect(inBody).toBeChecked()
      await expect(page.getByRole('checkbox', { name: `Kapak fotoğrafı: ${alt}` })).toBeChecked()
      const previewImages = page.locator('.wizard__preview img')
      await expect(previewImages).toHaveCount(2) // cover + body photo
      await inBody.uncheck()
      await expect(previewImages).toHaveCount(1)

      await page.getByRole('button', { name: 'Taslağı kaydet' }).click()
      await expect(wizard.getByRole('heading', { name: 'Taslak kaydedildi — sitede görünmüyor' })).toBeVisible()
      const r = await payload.findByID({ collection: 'ai-runs', id: runId, depth: 0 })
      const guideId = Number(r.resultRef!.split(':')[1])
      const draft = await payload.findByID({ collection: 'guides', id: guideId, locale: 'tr', draft: true, depth: 0 })
      expect(bodyPhotoIds(draft.body as never)).not.toContain(photoId)
      expect(draft.cover).toBe(photoId)
      expect(draft._status).toBe('draft')
      // After the run started the input box is empty again (the next Yeni yazı starts fresh).
      expect(await page.evaluate(() => localStorage.getItem('kp-yeni-yazi'))).toBeNull()

      // "Formda aç" → the edit screen. The editor's publish asks first; "Vazgeç" publishes nothing.
      await page.getByRole('link', { name: 'Formda aç' }).click()
      await expect(page).toHaveURL(new RegExp(`/admin/collections/guides/${guideId}`))
      const publicCount = async () => (await payload.find({ collection: 'guides', where: { id: { equals: guideId } }, overrideAccess: false, depth: 0 })).totalDocs
      await page.getByRole('button', { name: 'Yayınla: TR' }).click()
      const card = page.getByRole('dialog').filter({ hasText: 'Yayınlansın mı?' })
      await expect(card).toContainText(`«${topic} ${width}» Türkçe olarak sitede yayınlanacak.`)
      const cardAxe = await new AxeBuilder({ page }).include('.confirmation-modal').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
      expect(cardAxe.violations.filter((v) => v.impact === 'critical').map((v) => v.id)).toEqual([])
      for (const name of ['Evet, yayınla', 'Vazgeç']) expect((await card.getByRole('button', { name }).boundingBox())!.height).toBeGreaterThanOrEqual(48)
      await card.getByRole('button', { name: 'Vazgeç' }).click()
      await expect(card).toBeHidden()
      expect(await publicCount()).toBe(0)

      await page.getByRole('button', { name: 'Yayınla: TR' }).click()
      // #380 (decision 98): the press goes through publishDoc's endpoint, not Payload's REST update.
      const published = page.waitForResponse((r) => r.url().includes(`/api/guides/${guideId}/publish?`) && r.request().method() === 'PATCH')
      await card.getByRole('button', { name: 'Evet, yayınla' }).click()
      expect((await published).status()).toBe(200)
      await expect.poll(publicCount, { timeout: 15_000 }).toBe(1)
      // The form takes the answer as Payload's own: nothing left to publish.
      await expect(page.getByRole('button', { name: 'Yayınla: TR' })).toBeDisabled()
      await context.close()
    })

  test('a failed run says why and restarts with the same input', async ({ page }) => {
    const payload = await getPayload({ config })
    const owner = (await payload.find({ collection: 'users', where: { email: { equals: editor.email } }, depth: 0 })).docs[0]!
    const failed = await payload.create({
      collection: 'ai-runs',
      data: { kind: 'wizardGuide', status: 'failed', input: { topic: `Pergola ${run}`, notes: ['Alüminyum değil'], mediaIds: [] }, user: owner.id, error: 'Yapay zekâ şu an cevap vermedi. Biraz sonra sihirbazı yeniden başlatın.' },
    })
    await login({ page, user: editor })
    await page.goto(`/admin/yeni-yazi?run=${failed.id}`)
    await expect(page.getByRole('heading', { name: 'Hazırlanamadı' })).toBeVisible()
    await expect(page.locator('.wizard')).toContainText('Yapay zekâ şu an cevap vermedi.')
    await page.getByRole('button', { name: 'Yeniden başlat' }).click()
    await expect(page).toHaveURL(/\/admin\/yeni-yazi$/)
    await expect(page.getByLabel('Konu')).toHaveValue(`Pergola ${run}`)
    await expect(page.getByLabel('Bildikleriniz (isteğe bağlı)')).toHaveValue('Alüminyum değil')
  })

  test('the admin sees the run cost in the preview', async ({ page }) => {
    await login({ page, user: admin })
    const res = await page.request.post('/api/ai/runs', { data: { kind: 'wizardGuide', topic: `Maliyet ${run}` } })
    expect(res.status()).toBe(202)
    const { id } = (await res.json()) as { id: number }
    await page.goto(`/admin/yeni-yazi?run=${id}`)
    await expect(page.locator('.wizard__preview h1')).toHaveText(`Maliyet ${run}`, { timeout: 90_000 })
    await expect(page.locator('.wizard')).toContainText('Bu yazının yapay zekâ maliyeti:')
  })
})
