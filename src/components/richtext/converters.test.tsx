import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical'
import { RichText } from '@payloadcms/richtext-lexical/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { siteConverters } from './converters'

const CDN = 'https://cdn.kefkenahsap.com'
const photo = (extra: object = {}) => ({
  id: 7,
  status: 'approved',
  deletedAt: null,
  alt: 'Teras deck, ıroko',
  mimeType: 'image/webp',
  filename: 'teras.webp',
  url: `${CDN}/teras.webp`,
  width: 1600,
  height: 1200,
  sizes: { w640: { url: `${CDN}/teras-640x480.webp`, width: 640, height: 480 } },
  ...extra,
})

const doc = (...children: object[]) => ({ root: { type: 'root', version: 1, direction: null, format: '', indent: 0, children } }) as unknown as SerializedEditorState
const text = (t: string) => ({ type: 'text', version: 1, text: t, format: 0, detail: 0, mode: 'normal', style: '' })
const para = (...children: object[]) => ({ type: 'paragraph', version: 1, direction: null, format: '', indent: 0, children })
const upload = (value: unknown) => ({ type: 'upload', version: 3, id: 'a1', relationTo: 'media', value, fields: {}, format: '' })
const internalLink = (relationTo: string, value: unknown, newTab = false) =>
  para({ type: 'link', version: 3, id: 'l1', direction: null, format: '', indent: 0, fields: { linkType: 'internal', newTab, doc: { relationTo, value } }, children: [text('bu işe bakın')] })
const relationship = (relationTo: string, value: unknown) => ({ type: 'relationship', version: 2, format: '', relationTo, value })

const html = (data: SerializedEditorState, locale = 'tr') => renderToStaticMarkup(<RichText data={data} converters={siteConverters(locale)} />)

describe('upload node', () => {
  it('draws an approved, live photo from the CDN with srcset and its alt text', () => {
    const out = html(doc(upload(photo())))
    expect(out).toContain('alt="Teras deck, ıroko"')
    expect(out).toContain(`srcSet="${CDN}/teras-640x480.webp 640w, ${CDN}/teras.webp 1600w"`)
    expect(out).toContain('sizes=')
  })
  it('draws nothing for a photo that is not approved', () => {
    expect(html(doc(upload(photo({ status: 'pending' }))))).not.toContain('<img')
    expect(html(doc(upload(photo({ status: 'hidden' }))))).not.toContain('<img')
  })
  it('draws nothing for a photo in the trash', () => {
    expect(html(doc(upload(photo({ deletedAt: '2026-11-29T10:00:00.000Z' }))))).not.toContain('<img')
  })
  it('draws nothing for an unpopulated or missing photo, or a non-image file', () => {
    expect(html(doc(upload(7)))).not.toContain('<img')
    expect(html(doc(upload(null)))).not.toContain('<img')
    expect(html(doc(upload(photo({ mimeType: undefined }))))).not.toContain('<img')
    expect(html(doc(upload(photo({ mimeType: 'application/pdf' }))))).toBe('<div class="payload-richtext"></div>')
  })
})

describe('internal link', () => {
  it('links a live project to its localized path', () => {
    expect(html(doc(internalLink('projects', { id: 3, slug: 'kadikoy-teras', _status: 'published' })), 'en')).toContain('<a href="/en/projects/kadikoy-teras">bu işe bakın</a>')
    expect(html(doc(internalLink('categories', { id: 1, slug: 'deck' })))).toContain('<a href="/tr/deck">')
  })
  it('opens in a new tab when the editor asked for it', () => {
    expect(html(doc(internalLink('projects', { id: 3, slug: 'kadikoy-teras' }, true)))).toContain('<a href="/tr/projeler/kadikoy-teras" target="_blank" rel="noopener noreferrer">')
  })
  it('leaves plain text when the target is missing, in the trash, unpublished or has no slug', () => {
    for (const value of [null, 3, { id: 3, slug: 'x', deletedAt: '2026-11-29T10:00:00.000Z' }, { id: 3, slug: 'x', _status: 'draft' }, { id: 3, slug: null }]) {
      const out = html(doc(internalLink('projects', value)))
      expect(out).not.toContain('<a')
      expect(out).toContain('bu işe bakın')
    }
  })
  it('leaves plain text for a collection without a public page of its own', () => {
    expect(html(doc(internalLink('pages', { id: 2, slug: 'hakkimizda' })))).not.toContain('<a')
  })
  it('keeps custom links as they are', () => {
    const custom = para({ type: 'link', version: 3, direction: null, format: '', indent: 0, fields: { linkType: 'custom', url: 'https://example.com', newTab: false }, children: [text('dış')] })
    expect(html(doc(custom))).toContain('<a href="https://example.com">dış</a>')
  })
})

describe('relationship node', () => {
  it('draws nothing for a missing or trashed target', () => {
    expect(html(doc(relationship('projects', null)))).toBe('<div class="payload-richtext"></div>')
    expect(html(doc(relationship('projects', { id: 3, slug: 'x', title: 'Teras', deletedAt: '2026-11-29T10:00:00.000Z' })))).toBe('<div class="payload-richtext"></div>')
  })
  it('links a live target by its title', () => {
    expect(html(doc(relationship('guides', { id: 4, slug: 'deck-bakimi', title: 'Deck bakımı', _status: 'published' })))).toContain('<a href="/tr/rehber/deck-bakimi">Deck bakımı</a>')
  })
})

// Every Lexical render point must go through the shared converters, or a trashed/unapproved photo leaks (#276).
describe('render points', () => {
  const root = join(process.cwd(), 'src')
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
    })
  const users = files(root).filter((f) => !f.startsWith(join(root, 'components/richtext')) && readFileSync(f, 'utf8').includes("from '@payloadcms/richtext-lexical/react'"))

  it('finds the known render points', () => {
    expect(users.length).toBeGreaterThanOrEqual(7)
  })
  it.each(users.map((f) => [relative(root, f), f]))('%s uses the shared converters', (_name, file) => {
    const src = readFileSync(file, 'utf8')
    expect(src).toContain("from '@/components/richtext/converters'")
    for (const tag of src.match(/<RichText\b[^>]*>/g) ?? []) {
      // The prop is either siteConverters(...) inline or a local assigned from siteConverters(...).
      const value = tag.match(/converters=\{\s*([A-Za-z_$][\w$]*)/)?.[1]
      expect(value, tag).toBeDefined()
      if (value !== 'siteConverters') expect(src, `${value} must come from siteConverters`).toMatch(new RegExp(`\\b${value}\\s*=\\s*siteConverters\\(`))
    }
  })
})
