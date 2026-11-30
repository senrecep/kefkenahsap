import { describe, expect, it } from 'vitest'

import { mediaFields, whereUsedIn } from './whereUsed'

// A Lexical upload node as Payload stores it (depth 0: the value is the bare id).
const uploadNode = (id: number) => ({ type: 'upload', relationTo: 'media', value: id, fields: null, format: '', version: 3 })
const richText = (...children: unknown[]) => ({ root: { type: 'root', children: [{ type: 'paragraph', children }], direction: null, format: '', indent: 0, version: 1 } })

describe('mediaFields', () => {
  it('names every upload field that holds the photo, as a dotted path without locales or row indexes', () => {
    const project = { id: 1, title: { tr: 'Proje' }, cover: 7, gallery: [3, 7, 9] }
    expect(mediaFields(project, 7)).toEqual(['cover', 'gallery'])
    const category = { id: 2, name: { tr: 'Deck' }, cover: 4, seo: { title: { tr: null }, ogImage: 7 } }
    expect(mediaFields(category, 7)).toEqual(['seo.ogImage'])
    const homepage = { layout: [{ id: 'a', blockType: 'hero', image: 7, mobileImage: 7, slides: [5, 7], heading: { tr: 'Başlık', en: 'Heading' } }, { id: 'b', blockType: 'faq' }] }
    expect(mediaFields(homepage, 7)).toEqual(['layout.image', 'layout.mobileImage', 'layout.slides'])
    expect(mediaFields({ defaultOgImage: 7 }, 7)).toEqual(['defaultOgImage'])
    expect(mediaFields({ name: 'Ref', logo: 7 }, 7)).toEqual(['logo'])
  })

  it('names the rich-text field for an upload node, in any locale and at any depth', () => {
    const guide = { body: { tr: richText({ type: 'text', text: 'x' }), en: richText(uploadNode(7)) } }
    expect(mediaFields(guide, 7)).toEqual(['body'])
    expect(mediaFields({ story: { tr: richText(uploadNode(8)) } }, 7)).toEqual([])
  })

  it('reads populated values too and lists a field once', () => {
    expect(mediaFields({ cover: { id: 7, filename: 'x.webp' }, gallery: [{ id: 7 }, 7] }, 7)).toEqual(['cover', 'gallery'])
  })

  it('ignores other photos, empty fields and ids in fields that are not uploads', () => {
    expect(mediaFields({ id: 7, cover: null, gallery: [], category: 7, media: { docs: [7] } }, 7)).toEqual([])
  })
})

describe('whereUsedIn', () => {
  it('one row per document and field, the published and the draft version merged', () => {
    const rows = whereUsedIn(
      [
        { collection: 'projects', id: 1, title: 'Bahçe deck', doc: { cover: 7 } },
        // The latest draft of the same project also has it in its gallery.
        { collection: 'projects', id: 1, title: 'Bahçe deck', doc: { cover: 7, gallery: [7] } },
        { collection: 'homepage', id: 'homepage', title: 'Ana Sayfa', doc: { layout: [{ blockType: 'hero', image: 7 }] } },
        { collection: 'guides', id: 4, title: 'Yazı', doc: { cover: 9 } },
      ],
      7,
    )
    expect(rows).toEqual([
      { collection: 'projects', id: 1, title: 'Bahçe deck', field: 'cover' },
      { collection: 'projects', id: 1, title: 'Bahçe deck', field: 'gallery' },
      { collection: 'homepage', id: 'homepage', title: 'Ana Sayfa', field: 'layout.image' },
    ])
  })
})

describe('loadWhereUsed', () => {
  it('logs a read failure and returns Media.WhereUsedFailed without the raw message', async () => {
    const { loadWhereUsed } = await import('./whereUsed')
    const logged: unknown[] = []
    const boom = new Error('db down')
    const payload = { findByID: async () => { throw boom }, logger: { error: (...a: unknown[]) => logged.push(a) } }
    const r = await loadWhereUsed(payload as never, 7)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.errors[0]!.code).toBe('Media.WhereUsedFailed')
      expect(r.errors[0]!.description).not.toContain('db down')
    }
    expect(logged).toEqual([[{ err: boom, mediaId: 7 }, 'where used failed']])
  })
})
