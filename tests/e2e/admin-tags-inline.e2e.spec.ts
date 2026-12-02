import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { getPayload } from 'payload'
import sharp from 'sharp'

import config from '../../src/payload.config.js'
import { login } from '../helpers/login'

// #300 (decision 76/91): in the photo panel the editor turns the AI's suggested tag into a real one with one tap, and
// opens a new tag by hand, with the AI's other-language names written only when he presses "Oluştur".
const run = Date.now()
// The first account ever created becomes admin, so an admin is made first.
const owner = { email: `etiket-owner-${run}@local.test`, password: `etiket-${run}`, name: 'E2E Sahip', role: 'admin' as const }
const user = { email: `etiket-${run}@local.test`, password: `etiket-${run}`, name: 'E2E Etiket', role: 'editor' as const }
const categoryName = `E2E Etiket ${run}`
const suggested = `Havuz başı ${run}`
const byHand = `Kış bahçesi ${run}`
// An existing tag on another axis whose slug the AI's 'wood' name shares: offered as "+ Ekle", never duplicated.
const similar = `Pergola ${run}`
let categoryId: number
let similarId: number
let photoId: number

test.describe('Fotoğraf panelinde satır içi etiket (#300)', () => {
  test.describe.configure({ mode: 'serial', timeout: 180_000 })

  test.beforeAll(async () => {
    const payload = await getPayload({ config })
    await payload.create({ collection: 'users', data: owner })
    await payload.create({ collection: 'users', data: user })
    categoryId = (await payload.create({ collection: 'categories', locale: 'tr', data: { name: categoryName } })).id
    similarId = (await payload.create({ collection: 'tags', locale: 'tr', data: { name: similar, axis: 'type' } })).id
    const data = await sharp({ create: { width: 160, height: 120, channels: 3, background: { r: 120, g: 90, b: 60 } } }).jpeg().toBuffer()
    photoId = (
      await payload.create({
        collection: 'media',
        locale: 'tr',
        context: { skipAi: true },
        data: {
          title: `Etiket ${run}`,
          alt: `Etiket ${run} için tarif`,
          status: 'pending',
          category: categoryId,
          aiSuggestion: { promptVersion: 'tagImage@4', model: 'fake/model', at: '2026-11-30T09:00:00.000Z', tags: { type: [], wood: [similar.toLocaleUpperCase('tr')], setting: [suggested], finish: [], stage: [] }, confidence: 0.9, categoryAgrees: true },
        },
        file: { data, mimetype: 'image/jpeg', name: `etiket-${run}.jpg`, size: data.length },
      })
    ).id
  })

  test.afterAll(async () => {
    const payload = await getPayload({ config })
    await payload.delete({ collection: 'media', id: photoId, trash: true }).catch(() => null)
    await payload.delete({ collection: 'tags', where: { name: { in: [suggested, byHand, similar] } }, locale: 'tr' }).catch(() => null)
    await payload.delete({ collection: 'categories', id: categoryId }).catch(() => null)
    await payload.delete({ collection: 'users', where: { email: { in: [owner.email, user.email] } } })
  })

  const tagByName = async (name: string, locale: 'tr' | 'en' = 'tr') => {
    const payload = await getPayload({ config })
    const { docs } = await payload.find({ collection: 'tags', where: { name: { equals: name } }, locale: 'tr', depth: 0 })
    if (!docs[0] || locale === 'tr') return docs[0]
    return payload.findByID({ collection: 'tags', id: docs[0].id, locale, fallbackLocale: false, depth: 0 })
  }
  // WCAG 2.2 AA (no critical axe finding) and ≥48px for every visible button of the panel.
  async function audit(page: Page) {
    const panel = page.locator('.galeri-sheet')
    for (const h of await panel.locator('button:visible').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height)))
      expect(h).toBeGreaterThanOrEqual(48)
    const { violations } = await new AxeBuilder({ page }).include('.galeri-sheet').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
    expect(violations.filter((v) => v.impact === 'critical').map((v) => v.id), 'axe critical violations in the edit panel').toEqual([])
  }
  const photoTags = async () => (await (await getPayload({ config })).findByID({ collection: 'media', id: photoId, depth: 0 })).tags

  test('editor: one tap on the suggestion chip creates the tag and adds it to the photo', async ({ browser }) => {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
    await login({ page, user })
    await page.goto('/admin/galeri')
    await page.getByRole('combobox', { name: 'Kategori', exact: true }).selectOption({ label: categoryName })
    await page.getByRole('button', { name: new RegExp(`^Etiket ${run}, .*: düzenle$`) }).click()
    const panel = page.getByRole('dialog', { name: 'Fotoğrafı düzenle' })
    const suggestions = panel.getByRole('group', { name: 'Yapay zekânın önerdiği yeni etiketler' })
    await expect(suggestions).toBeVisible()
    await audit(page)
    // "+ Ekle" follows the same rule as "+ Oluştur" beside it: the server attaches the existing tag, no Kaydet.
    await suggestions.getByRole('button', { name: `+ Ekle: ${similar}` }).click()
    await expect(panel.getByRole('group', { name: 'Ürün türü' }).getByLabel(similar)).toBeChecked()
    await expect.poll(photoTags).toEqual([similarId])
    await suggestions.getByRole('button', { name: `+ Oluştur: ${suggested}` }).click()

    // The chip turns into a ticked tag under its axis; no Kaydet needed, the server attached it.
    await expect(panel.getByRole('group', { name: 'Mekan' }).getByLabel(suggested)).toBeChecked()
    await expect(suggestions).toHaveCount(0)
    const tag = await tagByName(suggested)
    expect(tag).toMatchObject({ axis: 'setting', name: suggested })
    expect(await photoTags()).toEqual([similarId, tag!.id])
    // The chip writes only the Turkish name; the other languages come from the translateDoc job (decision 102, #382:
    // tests/int/auto-translate.int.spec.ts), which the running server may already have done, so no locale check here.
    await page.context().close()
  })

  test('editor: "Yeni etiket" with the AI\'s English name, written only on "Oluştur"', async ({ browser }) => {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
    await login({ page, user })
    await page.goto('/admin/galeri')
    await page.getByRole('combobox', { name: 'Kategori', exact: true }).selectOption({ label: categoryName })
    await page.getByRole('button', { name: new RegExp(`^Etiket ${run}, .*: düzenle$`) }).click()
    const panel = page.getByRole('dialog', { name: 'Fotoğrafı düzenle' })
    await panel.getByRole('button', { name: '+ Yeni etiket' }).click()
    const card = panel.getByRole('group', { name: 'Yeni etiket' })

    // A name an existing tag already has (other case, no Turkish letters) offers that tag instead of a second one.
    await card.getByLabel('Etiketin adı').fill(suggested.toLocaleUpperCase('tr').replace('Ş', 'S'))
    await expect(card.getByRole('button', { name: `“${suggested}” etiketini ekle` })).toBeVisible()
    await expect(card.getByRole('button', { name: 'Oluştur' })).toHaveCount(0)

    await card.getByLabel('Etiketin adı').fill(byHand)
    // #383: the AI's axis arrives preselected (the fake says "setting" for a non-wood name); clear it to test Enter.
    const axisSelect = card.getByRole('combobox', { name: 'Ne tür bir etiket?' })
    await expect(axisSelect).toHaveValue('setting')
    await axisSelect.selectOption('')
    // Enter in the card neither saves nor closes the panel (it sits inside the panel's form), nor creates without an axis.
    await card.getByLabel('Etiketin adı').press('Enter')
    await expect(card).toBeVisible()
    expect(await tagByName(byHand)).toBeUndefined()
    await axisSelect.selectOption({ label: 'Mekan' })
    await audit(page)
    await card.getByRole('button', { name: 'Yapay zekâ önersin' }).click()
    await expect(card.getByLabel('İngilizce')).toHaveValue(`[EN] ${byHand}`)
    // Suggested is not written: the tag does not exist until "Oluştur".
    expect(await tagByName(byHand)).toBeUndefined()
    await card.getByLabel('Rusça').fill('')
    // Enter in a filled card creates the tag, like "Oluştur".
    await card.getByLabel('Almanca').press('Enter')

    await expect(panel.getByRole('group', { name: 'Mekan' }).getByLabel(byHand)).toBeChecked()
    const tag = await tagByName(byHand)
    expect((await tagByName(byHand, 'en'))?.name).toBe(`[EN] ${byHand}`)
    const ru = await (await getPayload({ config })).findByID({ collection: 'tags', id: tag!.id, locale: 'ru', fallbackLocale: false, depth: 0 })
    expect(ru.name ?? null).toBeNull()
    expect(await photoTags()).toEqual([similarId, (await tagByName(suggested))!.id, tag!.id])
    await page.context().close()
  })

  test('editor at 390px: typing a name preselects the AI\'s axis, which he can change; nothing is written', async ({ browser }) => {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage()
    await login({ page, user })
    await page.goto('/admin/galeri')
    await page.getByRole('combobox', { name: 'Kategori', exact: true }).selectOption({ label: categoryName })
    await page.getByRole('button', { name: new RegExp(`^Etiket ${run}, .*: düzenle$`) }).click()
    const panel = page.getByRole('dialog', { name: 'Fotoğrafı düzenle' })
    await panel.getByRole('button', { name: '+ Yeni etiket' }).click()
    const card = panel.getByRole('group', { name: 'Yeni etiket' })
    const axisSelect = card.getByRole('combobox', { name: 'Ne tür bir etiket?' })
    const wood = `Iroko ${run}`

    await card.getByLabel('Etiketin adı').fill(wood)
    await expect(axisSelect).toHaveValue('wood')
    await expect(card.getByRole('status')).toHaveText('Türü yapay zekâ önerdi. Doğru değilse değiştirin.')
    await audit(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)

    // A new name drops the old suggestion; a failed one (here the rate limit) leaves the card to work by hand.
    await page.route('**/api/ai/tag-axis', (r) => r.fulfill({ status: 429, json: { code: 'AI.RateLimited', message: 'sınır' } }))
    const failed = page.waitForResponse('**/api/ai/tag-axis')
    await card.getByLabel('Etiketin adı').fill(`Havuz kenarı ${run}`)
    await expect(axisSelect).toHaveValue('')
    await expect(card.getByRole('status')).toHaveCount(0)
    await failed
    await expect(axisSelect).toHaveValue('')
    await expect(card.getByRole('status')).toHaveCount(0)
    await expect(card.getByRole('button', { name: 'Oluştur' })).toBeDisabled()
    await page.unroute('**/api/ai/tag-axis')

    // His own choice wins and the AI note goes away; nothing exists until "Oluştur".
    await axisSelect.selectOption({ label: 'Mekan' })
    await expect(card.getByRole('status')).toHaveCount(0)
    await expect(axisSelect).toHaveValue('setting')
    expect(await tagByName(wood)).toBeUndefined()
    await card.getByRole('button', { name: 'Vazgeç' }).click()
    await page.context().close()
  })
})
