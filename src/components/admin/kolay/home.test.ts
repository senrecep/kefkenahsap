import { describe, expect, it } from 'vitest'

import { budgetLine, homeCards } from './home'

const counts = { pending: 12, leads: 2, failed: 1 }
// Today's admin: the Galeri view exists, no wizard, Hazırlananlar or trash screen yet.
const today = { galeri: { path: '/galeri' } }

describe('homeCards (editor home, #291)', () => {
  it('shows the four everyday cards with their counts, each pointing at its screen', () => {
    expect(homeCards(today, counts)).toEqual([
      { key: 'addPhotos', label: 'Fotoğraf ekle', href: '/admin/galeri' },
      { key: 'pending', label: 'Onay bekleyenler', href: '/admin/galeri?durum=onay-bekleyen', count: 12 },
      { key: 'leads', label: 'Yeni talepler', href: '/admin/collections/leads?where[status][equals]=new', count: 2 },
      // No pill of its own: these photos wait under "Onay bekleyen" with their "Hazırlanamadı" badge.
      { key: 'failed', label: 'Hazırlanamayanlar', href: '/admin/galeri?durum=onay-bekleyen', count: 1 },
    ])
  })

  it('adds a card only once its screen is registered, in the brief order', () => {
    const all = {
      ...today,
      'yeni-yazi': { path: '/yeni-yazi' },
      'yeni-proje': { path: '/yeni-proje' },
      'kategori-metni': { path: '/kategori-metni' },
      hazirlananlar: { path: '/hazirlananlar' },
      'cop-kutusu': { path: '/cop-kutusu' },
    }
    expect(homeCards(all, counts).map((c) => [c.label, c.href])).toEqual([
      ['Fotoğraf ekle', '/admin/galeri'],
      ['Onay bekleyenler', '/admin/galeri?durum=onay-bekleyen'],
      ['Yeni talepler', '/admin/collections/leads?where[status][equals]=new'],
      ['Hazırlanamayanlar', '/admin/galeri?durum=onay-bekleyen'],
      ['Yeni yazı', '/admin/yeni-yazi'],
      ['Fotoğraflardan proje', '/admin/yeni-proje'],
      ['Kategori metni', '/admin/kategori-metni'],
      ['Hazırlananlar', '/admin/hazirlananlar'],
      ['Çöp kutusu', '/admin/cop-kutusu'],
    ])
  })

  it('prefers the Fotoğraflar view and follows the configured admin route', () => {
    expect(homeCards({ ...today, fotograflar: { path: '/fotolar' } }, counts, '/yonetim').map((c) => c.href)).toEqual([
      '/yonetim/fotolar',
      '/yonetim/fotolar?durum=onay-bekleyen',
      '/yonetim/collections/leads?where[status][equals]=new',
      '/yonetim/fotolar?durum=onay-bekleyen',
    ])
  })

  it('drops the photo cards when no photo screen exists', () => {
    expect(homeCards({}, counts).map((c) => c.key)).toEqual(['leads'])
  })
})

describe('budgetLine (admin always, editor from 80%)', () => {
  it('shows nothing when no monthly limit is set', () => {
    expect(budgetLine('admin', null)).toBeNull()
    expect(budgetLine('editor', null)).toBeNull()
  })

  it('hides the line from the editor below 80% and shows it from exactly 80%', () => {
    expect(budgetLine('editor', 79.99)).toBeNull()
    expect(budgetLine('editor', 80)).toEqual({ tone: 'warn', text: 'Bu ayki yapay zekâ bütçesinden kullanılan: %80' })
  })

  it('always shows the admin the share used, quiet below 80%, rounded down so it never claims 80 early', () => {
    expect(budgetLine('admin', 0)).toEqual({ tone: 'info', text: 'Bu ayki yapay zekâ bütçesinden kullanılan: %0' })
    expect(budgetLine('admin', 79.99)).toEqual({ tone: 'info', text: 'Bu ayki yapay zekâ bütçesinden kullanılan: %79' })
  })

  it('says what still works once the budget is spent', () => {
    const full = { tone: 'warn', text: 'Bu ay için yapay zekâ bütçesi doldu. Fotoğraf yükleme ve elle düzenleme çalışmaya devam eder.' }
    expect(budgetLine('editor', 100)).toEqual(full)
    expect(budgetLine('admin', 100)).toEqual(full)
  })
})
