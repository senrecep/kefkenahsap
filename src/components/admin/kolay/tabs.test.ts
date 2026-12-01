import { describe, expect, it } from 'vitest'

import { activeTab, shellTabs } from './tabs'

const editor = { role: 'editor' }
const admin = { role: 'admin' }
// Today's admin: the Galeri view exists, no Fotoğraflar or Asistan view yet.
const today = { galeri: { path: '/galeri' } }

describe('shellTabs (phone bottom bar, brief §1)', () => {
  it('gives an editor the tabs whose routes exist, in the brief order, and hides Asistan until its view lands', () => {
    expect(shellTabs(editor, today).map((t) => [t.label, t.href])).toEqual([
      ['Ana sayfa', '/admin'],
      ['Fotoğraflar', '/admin/galeri'],
      ['Ekle', null],
      ['Talepler', '/admin/collections/leads'],
    ])
  })

  it('shows Asistan in the fourth cell once an asistan view is registered', () => {
    expect(shellTabs(editor, { ...today, asistan: { path: '/asistan' } }).map((t) => t.label)).toEqual(['Ana sayfa', 'Fotoğraflar', 'Ekle', 'Asistan', 'Talepler'])
  })

  it('prefers the Fotoğraflar view over Galeri when both exist', () => {
    expect(shellTabs(editor, { ...today, fotograflar: { path: '/fotograflar' } }).find((t) => t.key === 'photos')?.href).toBe('/admin/fotograflar')
  })

  it("links to each view's own path under the configured admin route", () => {
    const tabs = shellTabs(editor, { fotograflar: { path: '/fotolar' } }, '/yonetim')
    expect(tabs.map((t) => t.href)).toEqual(['/yonetim', '/yonetim/fotolar', null, '/yonetim/collections/leads'])
    expect(tabs.find((t) => t.key === 'add')?.items[1].href).toBe('/yonetim/collections/projects/create')
  })

  it('drops Fotoğraflar and the photo row of Ekle when no photo view exists', () => {
    const tabs = shellTabs(editor, {})
    expect(tabs.map((t) => t.key)).toEqual(['home', 'add', 'leads'])
    expect(tabs.find((t) => t.key === 'add')?.items.map((i) => i.label)).toEqual(['Yeni proje', 'Yeni yazı'])
  })

  it('fills the Ekle sheet with three 64px rows: photo, project, guide', () => {
    expect(shellTabs(editor, today).find((t) => t.key === 'add')?.items).toEqual([
      { label: 'Fotoğraf ekle', href: '/admin/galeri' },
      { label: 'Yeni proje', href: '/admin/collections/projects/create' },
      { label: 'Yeni yazı', href: '/admin/collections/guides/create' },
    ])
  })

  it('points Yeni yazı at the guide wizard once its view is registered (#297)', () => {
    const items = shellTabs(editor, { ...today, 'yeni-yazi': { path: '/yeni-yazi' } }).find((t) => t.key === 'add')?.items
    expect(items?.find((i) => i.label === 'Yeni yazı')?.href).toBe('/admin/yeni-yazi')
    // #301: the project wizard, once registered.
    const withProject = shellTabs(editor, { ...today, 'yeni-proje': { path: '/yeni-proje' } }).find((t) => t.key === 'add')?.items
    expect(withProject?.find((i) => i.label === 'Yeni proje')?.href).toBe('/admin/yeni-proje')
  })

  it('gives the admin and a signed-out visitor no bar (editor-only shell)', () => {
    expect(shellTabs(admin, today)).toEqual([])
    expect(shellTabs(null, today)).toEqual([])
  })
})

describe('activeTab', () => {
  const tabs = shellTabs(editor, today)

  it('marks the tab whose route the path is in, the longest match winning over Ana sayfa', () => {
    expect(activeTab(tabs, '/admin')).toBe('home')
    expect(activeTab(tabs, '/admin/galeri')).toBe('photos')
    expect(activeTab(tabs, '/admin/collections/leads/12')).toBe('leads')
  })

  it('marks Ekle on a create screen it links to, and nothing on other screens', () => {
    expect(activeTab(tabs, '/admin/collections/guides/create')).toBe('add')
    expect(activeTab(tabs, '/admin/collections/guides/7')).toBeNull()
    expect(activeTab(tabs, '/admin/galerix')).toBeNull()
  })
})
