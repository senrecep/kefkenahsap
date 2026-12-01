import { describe, expect, it } from 'vitest'

import { formLink, runPreview } from './links'

// Expected values from the registered admin views (payload.config admin.components.views) and the issue (#308).
const views = { 'yeni-yazi': { path: '/yeni-yazi' }, 'kategori-metni': { path: '/kategori-metni' }, hazirlananlar: { path: '/hazirlananlar' } }

describe('agent draft links (#308)', () => {
  it('a guide or category run previews in its wizard on that run', () => {
    expect(runPreview('wizardGuide', 12, views, '/admin')).toBe('/admin/yeni-yazi?run=12')
    expect(runPreview('draftCategory', 7, views, '/admin')).toBe('/admin/kategori-metni?run=7')
  })
  it('a project run previews in the project wizard (#301) once that view is registered', () => {
    expect(runPreview('draftProject', 3, { ...views, 'yeni-proje': { path: '/yeni-proje' } }, '/admin')).toBe('/admin/yeni-proje?run=3')
  })
  it('a run whose wizard view is not registered goes to Hazırlananlar; with neither there is no link', () => {
    expect(runPreview('draftProject', 3, views, '/admin')).toBe('/admin/hazirlananlar')
    expect(runPreview('wizardGuide', 3, {}, '/admin')).toBeNull()
  })
  it('the form link is the record’s edit screen', () => {
    expect(formLink('categories', 5, '/panel')).toBe('/panel/collections/categories/5')
  })
})
