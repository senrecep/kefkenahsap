import { describe, expect, it } from 'vitest'

import { Maybe } from 'tsentials/maybe'

import { editorMediaRedirect } from './mediaRoute'

// #289 (decision 68): the editor never sees Payload's Görseller screens; every media route lands on Fotoğraflar.
describe('editorMediaRedirect', () => {
  it.each([[[]], [['42']], [['create']], [['42', 'versions']], [['42', 'api']]])('editor on %j goes to Fotoğraflar', (rest) => {
    expect(Maybe.getOrUndefined(editorMediaRedirect('editor', rest, '/admin'))).toBe('/admin/galeri')
  })

  it.each([[['trash']], [['trash', '7']]])('editor on the trash route %j goes to Çöp kutusu', (rest) => {
    expect(Maybe.getOrUndefined(editorMediaRedirect('editor', rest, '/admin'))).toBe('/admin/galeri?durum=cop')
  })

  it('follows the configured admin route', () => {
    expect(Maybe.getOrUndefined(editorMediaRedirect('editor', [], '/panel'))).toBe('/panel/galeri')
  })

  it('the admin keeps every media screen', () => {
    expect(editorMediaRedirect('admin', [], '/admin').hasValue).toBe(false)
    expect(editorMediaRedirect('admin', ['trash'], '/admin').hasValue).toBe(false)
  })

  // Payload's own page sends a visitor without a session to the login screen.
  it('no user is left to Payload', () => {
    expect(editorMediaRedirect(undefined, ['42'], '/admin').hasValue).toBe(false)
  })
})
