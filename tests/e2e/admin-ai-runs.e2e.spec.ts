import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { login } from '../helpers/login'

// #296: a wizard run survives a closed page. Started through POST /api/ai/runs (the wizard screen is #297), answered by
// the fake model in the background job; the editor finds it again under "Hazırlananlar" on the home page.
const run = Date.now()
const editor = { email: `runs-ed-${run}@local.test`, password: `runs-${run}`, name: 'Ahmet Usta', role: 'editor' as const }
const admin = { email: `runs-ad-${run}@local.test`, password: `runs-${run}`, name: 'E2E Runs Admin', role: 'admin' as const }
const topic = `Deck bakımı E2E ${run}`

test.describe('Hazırlananlar (#296)', () => {
  test.beforeAll(async () => {
    const payload = await getPayload({ config })
    // Admin first: on an empty DB the first account becomes an admin whatever its role says.
    for (const data of [admin, editor]) await payload.create({ collection: 'users', data })
  })

  test.afterAll(async () => {
    const payload = await getPayload({ config })
    const users = await payload.find({ collection: 'users', where: { email: { in: [editor.email, admin.email] } }, depth: 0 })
    const runs = await payload.find({ collection: 'ai-runs', where: { user: { in: users.docs.map((u) => u.id) } }, depth: 0, pagination: false })
    const guides = runs.docs.map((r) => r.resultRef?.split(':')[1]).filter(Boolean).map(Number)
    await payload.delete({ collection: 'ai-usage', where: { docRef: { in: runs.docs.map((r) => `ai-runs:${r.id}`) } } })
    await payload.delete({ collection: 'ai-runs', where: { id: { in: runs.docs.map((r) => r.id) } } })
    if (guides.length) await payload.delete({ collection: 'guides', where: { id: { in: guides } } })
    await payload.delete({ collection: 'users', where: { email: { in: [editor.email, admin.email] } } })
  })

  test('start the wizard, close the page, return to the draft from Hazırlananlar on the home page', async ({ browser }) => {
    test.setTimeout(120_000)
    const context = await browser.newContext({ viewport: { width: 360, height: 800 } })
    const first = await context.newPage()
    await login({ page: first, user: editor })
    const res = await first.request.post('/api/ai/runs', { data: { kind: 'wizardGuide', topic, notes: 'Yılda bir yağlanır\nÖnce yıkanır' } })
    expect(res.status()).toBe(202)
    const { id } = (await res.json()) as { id: number }
    await first.close()

    const page = await context.newPage()
    await page.goto('/admin')
    await page.locator('.editor-home').getByRole('link', { name: /^Hazırlananlar/ }).click()
    await expect(page).toHaveURL(/\/admin\/hazirlananlar$/)
    // The job runs in the background (in-process kick): the run moves from "Hazırlanıyor" to "Hazır".
    const ready = page.locator(`section[aria-labelledby="prepared-ready"] [data-run="${id}"] a`)
    await expect(async () => {
      await page.reload()
      await expect(ready).toBeVisible({ timeout: 1000 })
    }).toPass({ timeout: 60_000 })
    await expect(ready).toContainText(topic)
    expect((await ready.boundingBox())!.height).toBeGreaterThanOrEqual(48)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
    const { violations } = await new AxeBuilder({ page }).include('.prepared').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
    expect(violations.filter((v) => v.impact === 'critical').map((v) => v.id)).toEqual([])

    // Until the wizard screen (#297) registers `yeni-yazi`, a ready run opens its guide draft (with live preview).
    await ready.click()
    await expect(page).toHaveURL(/\/admin\/collections\/guides\/\d+/)
    await expect(page.locator('#field-title')).toHaveValue(topic)

    // Polling: the run is the editor's own and reports the draft it made.
    const status = await page.request.get(`/api/ai/runs/${id}`)
    expect(await status.json()).toMatchObject({ id, status: 'ready', result: { collection: 'guides' } })
    await context.close()
  })

  test("another person's run is not on their Hazırlananlar and its status is 403", async ({ browser }) => {
    const payload = await getPayload({ config })
    const owner = (await payload.find({ collection: 'users', where: { email: { equals: editor.email } }, depth: 0 })).docs[0]!
    const r = await payload.create({ collection: 'ai-runs', data: { kind: 'wizardGuide', status: 'failed', input: { topic: `Başkasının ${run}` }, user: owner.id, error: 'x' } })
    const other = { email: `runs-ot-${run}@local.test`, password: `runs-${run}`, name: 'Başka', role: 'editor' as const }
    const u = await payload.create({ collection: 'users', data: other })
    try {
      const page = await (await browser.newContext()).newPage()
      await login({ page, user: other })
      await page.goto('/admin/hazirlananlar')
      await expect(page.getByText('Henüz hazırlanan bir yazı yok.')).toBeVisible()
      expect((await page.request.get(`/api/ai/runs/${r.id}`)).status()).toBe(403)
    } finally {
      await payload.delete({ collection: 'ai-runs', id: r.id })
      await payload.delete({ collection: 'users', id: u.id })
    }
  })
})
