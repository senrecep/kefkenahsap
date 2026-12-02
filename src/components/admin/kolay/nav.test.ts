import { describe, expect, it } from 'vitest'

import { editorHiddenEntities, navEntities, navLinks } from './nav'

const editor = { id: 1, role: 'editor' }
const admin = { id: 2, role: 'admin' }
// What Payload's own `admin.hidden` leaves an editor today (tests/int/admin-menu.int.spec.ts).
const visible = {
  collections: ['media', 'categories', 'projects', 'guides', 'leads', 'outgoing-emails', 'email-templates'],
  globals: ['siteSettings'],
}

describe('navEntities (editor menu, decision 67, #293)', () => {
  it('cuts the editor nav to Projeler, Yazılar, Talepler, Giden E-postalar and Site Bilgileri', () => {
    expect(navEntities(editor, visible)).toEqual({ collections: ['projects', 'guides', 'leads', 'outgoing-emails'], globals: ['siteSettings'] })
  })

  it('is an allowlist: an entity added later never reaches the editor nav', () => {
    expect(navEntities(editor, { collections: ['projects', 'brand-new'], globals: ['newGlobal'] })).toEqual({ collections: ['projects'], globals: [] })
  })

  it('leaves the admin nav whole', () => {
    expect(navEntities(admin, visible)).toBe(visible)
  })
})

describe('navLinks (Kolay entries above the Payload nav)', () => {
  it('today: Ana sayfa and Fotoğraflar', () => {
    expect(navLinks(editor, { galeri: { path: '/galeri' } })).toEqual([
      { label: 'Ana sayfa', href: '/admin' },
      { label: 'Fotoğraflar', href: '/admin/galeri' },
    ])
  })

  it('adds "Kategoriler (metin)" only once its screen (#302) is registered', () => {
    expect(navLinks(editor, { galeri: { path: '/galeri' }, 'kategori-metni': { path: '/kategori-metni' } }, '/panel')).toEqual([
      { label: 'Ana sayfa', href: '/panel' },
      { label: 'Fotoğraflar', href: '/panel/galeri' },
      { label: 'Kategoriler (metin)', href: '/panel/kategori-metni' },
    ])
  })

  it('adds "Asistan" once its full screen (#384) is registered', () => {
    expect(navLinks(editor, { galeri: { path: '/galeri' }, asistan: { path: '/asistan' } })).toEqual([
      { label: 'Ana sayfa', href: '/admin' },
      { label: 'Fotoğraflar', href: '/admin/galeri' },
      { label: 'Asistan', href: '/admin/asistan' },
    ])
  })
})

it('the admin gets no "Ana sayfa" link: its nav already lists the site\'s "Ana Sayfa" global', () => {
  expect(navLinks(admin, { galeri: { path: '/galeri' } })).toEqual([{ label: 'Fotoğraflar', href: '/admin/galeri' }])
})

describe('editorHiddenEntities (dashboard cards)', () => {
  it('lists every entity outside the editor menu', () => {
    expect(editorHiddenEntities({ collections: [...visible.collections, 'users'], globals: ['siteSettings', 'homepage'] })).toEqual(['media', 'categories', 'email-templates', 'users', 'homepage'])
  })
})
