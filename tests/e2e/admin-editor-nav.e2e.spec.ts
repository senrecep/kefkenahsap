import { expect, test, type Page } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { login } from '../helpers/login'

// #293: the editor's menu is decision 67's list, cut on the server (not CSS); advanced project fields are hidden from editors and survive their saves.
const run = Date.now()
const editor = { email: `nav-ed-${run}@local.test`, password: `nav-${run}`, name: 'Nav Editör', role: 'editor' as const }
const admin = { email: `nav-ad-${run}@local.test`, password: `nav-${run}`, name: 'Nav Admin', role: 'admin' as const }
const editorMenu = ['Ana sayfa', 'Fotoğraflar', 'Kategoriler (metin)', 'Asistan', 'Projeler', 'Yazılar', 'Talepler', 'Giden E-postalar', 'Site Bilgileri']
let projectId: number
let referenceId: number

const navLabels = (page: Page) => page.locator('.nav .nav__link-label').allTextContents()

test.describe('editor menu and advanced fields (#293)', () => {
  test.beforeAll(async () => {
    const payload = await getPayload({ config })
    // Admin first: on an empty DB the first account becomes an admin whatever its role says.
    for (const data of [admin, editor]) await payload.create({ collection: 'users', data })
    referenceId = (await payload.create({ collection: 'references', data: { name: `Referans ${run}` } })).id
    const advanced = { areaValue: 40, areaUnit: 'm2' as const, reference: referenceId, mapPin: { lat: 41.1, lng: 29.05 } }
    projectId = (
      await payload.create({
        collection: 'projects',
        locale: 'tr',
        data: { title: `Gelişmiş ${run}`, slug: `gelismis-${run}`, duration: '3 hafta', ...advanced, _status: 'published' },
      })
    ).id
    await payload.update({ collection: 'projects', id: projectId, locale: 'en', data: { title: `Advanced ${run}`, slug: `advanced-${run}`, duration: '3 weeks', _status: 'published' } })
  })

  test.afterAll(async () => {
    const payload = await getPayload({ config })
    await payload.delete({ collection: 'projects', id: projectId })
    await payload.delete({ collection: 'references', id: referenceId })
    await payload.delete({ collection: 'users', where: { email: { in: [editor.email, admin.email] } } })
  })

  test('editor at 1440: exactly the decision-67 menu, every item opens its screen', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await login({ page, user: editor })
    expect(await navLabels(page)).toEqual(editorMenu)
    // Real cut, not CSS: the hidden entries are not in the DOM at all.
    await expect(page.locator('.nav a[href*="/collections/media"], .nav a[href*="/collections/categories"], .nav a[href*="/collections/email-templates"]')).toHaveCount(0)
    const hrefs = await page.locator('.nav a.nav__link').evaluateAll((els) => els.map((e) => e.getAttribute('href')!))
    expect(hrefs).toHaveLength(editorMenu.length)
    for (const href of hrefs) expect((await page.goto(href))?.status(), href).toBe(200)
  })

  test('editor at 390: the nav drawer holds the same menu', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 })
    await login({ page, user: editor })
    await page.locator('.app-header__mobile-nav-toggler').click()
    await expect(page.locator('.nav__mobile-close')).toBeVisible()
    expect(await navLabels(page)).toEqual(editorMenu)
  })

  test('admin keeps the full menu with Fotoğraflar on top', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await login({ page, user: admin })
    const labels = await navLabels(page)
    expect(labels[0]).toBe('Fotoğraflar')
    for (const label of [...editorMenu.slice(1), 'Ana Sayfa', 'Görseller', 'Kategoriler', 'E-posta Şablonları', 'Etiketler', 'Kullanıcılar', 'AI Ayarları']) expect(labels).toContain(label)
  })

  test('project form: the editor misses the advanced fields, a draft save and a publish keep them', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await login({ page, user: editor })
    await page.goto(`/admin/collections/projects/${projectId}`)
    await page.getByRole('button', { name: 'Künye' }).click()
    await expect(page.locator('#field-city')).toBeVisible()
    for (const id of ['slug', 'areaValue', 'areaUnit', 'duration', 'reference', 'mapPin__lat', 'mapPin__lng']) await expect(page.locator(`#field-${id}`), id).toHaveCount(0)

    await page.locator('#field-city').fill('İstanbul')
    await page.locator('#action-save-draft').click()
    await expect(page.locator('.payload-toast-container')).toContainText(/başarı|kaydedildi/i)
    await page.getByRole('button', { name: 'Yayınla: TR' }).click()
    // #297: the editor's press asks first.
    await page.getByRole('dialog').filter({ hasText: 'Yayınlansın mı?' }).getByRole('button', { name: 'Evet, yayınla' }).click()

    const payload = await getPayload({ config })
    const published = async () => payload.findByID({ collection: 'projects', id: projectId, locale: 'all', draft: false, depth: 0 })
    await expect.poll(async () => (await published()).city).toBe('İstanbul')
    expect(await published()).toMatchObject({
      slug: { tr: `gelismis-${run}`, en: `advanced-${run}` },
      duration: { tr: '3 hafta', en: '3 weeks' },
      areaValue: 40,
      areaUnit: 'm2',
      reference: referenceId,
      mapPin: { lat: 41.1, lng: 29.05 },
    })
  })

  test('the admin still sees every advanced field', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await login({ page, user: admin })
    await page.goto(`/admin/collections/projects/${projectId}`)
    await expect(page.locator('#field-slug')).toHaveValue(`gelismis-${run}`)
    await page.getByRole('button', { name: 'Künye' }).click()
    for (const id of ['areaValue', 'duration', 'mapPin__lat']) await expect(page.locator(`#field-${id}`), id).toBeVisible()
  })

  test('guide form: no SEO tab, slug or author box for the editor; a draft save and a publish keep them', async ({ page }) => {
    const payload = await getPayload({ config })
    const seo = { tr: { title: `SEO başlık ${run}`, description: 'Google açıklaması' }, en: { title: `SEO title ${run}`, description: 'Google description' } }
    const guide = await payload.create({ collection: 'guides', locale: 'tr', data: { title: `Rehber ${run}`, slug: `rehber-${run}`, showAuthor: true, seo: seo.tr, _status: 'published' } })
    try {
      await payload.update({ collection: 'guides', id: guide.id, locale: 'en', data: { title: `Guide ${run}`, slug: `guide-${run}`, seo: seo.en, _status: 'published' } })
      await page.setViewportSize({ width: 1440, height: 900 })
      await login({ page, user: editor })
      await page.goto(`/admin/collections/guides/${guide.id}`)
      // Payload keeps a failed tab's button in the DOM with `hidden`.
      await expect(page.locator('.tabs-field__tab-button:visible')).toHaveText(['Metin', 'Görseller'])
      await expect(page.locator('#field-slug')).toHaveCount(0)
      await expect(page.locator('#field-showAuthor')).toHaveCount(0)

      await page.locator('#field-excerpt').fill('Kısa cevap.')
      await page.locator('#action-save-draft').click()
      await expect(page.locator('.payload-toast-container')).toContainText(/başarı|kaydedildi/i)
      await page.getByRole('button', { name: 'Yayınla: TR' }).click()
      // #297: the editor's press asks first.
      await page.getByRole('dialog').filter({ hasText: 'Yayınlansın mı?' }).getByRole('button', { name: 'Evet, yayınla' }).click()

      const published = async () => payload.findByID({ collection: 'guides', id: guide.id, locale: 'all', draft: false, depth: 0 })
      await expect.poll(async () => (await published()).excerpt).toMatchObject({ tr: 'Kısa cevap.' })
      expect(await published()).toMatchObject({ slug: { tr: `rehber-${run}`, en: `guide-${run}` }, showAuthor: true, seo: { title: { tr: seo.tr.title, en: seo.en.title }, description: { tr: seo.tr.description, en: seo.en.description } } })
    } finally {
      await payload.delete({ collection: 'guides', id: guide.id })
    }
  })
})
