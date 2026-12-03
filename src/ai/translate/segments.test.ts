import { describe, expect, it } from 'vitest'

import { applySegments, clearFields, collectSegments, fieldTexts, isMissing, isTranslatable, onlyFields, sourceChars, TRANSLATE_SPECS } from './segments'

const text = (t: string, format = 0) => ({ mode: 'normal', text: t, type: 'text', style: '', detail: 0, format, version: 1 })
// Shaped like the seed guides: heading, paragraph with bold + link, list, a line break, a table cell.
const body = {
  root: {
    type: 'root', format: '', indent: 0, version: 1, direction: null,
    children: [
      { tag: 'h2', type: 'heading', format: '', indent: 0, version: 1, direction: null, children: [text("Deck'e ne zaman bakım gerekir?")] },
      {
        type: 'paragraph', format: '', indent: 0, version: 1, direction: null, textFormat: 0,
        children: [
          text('Emprenyeli çam '),
          text('her yıl', 1),
          { type: 'linebreak', version: 1 },
          { type: 'link', version: 1, fields: { url: '/tr/deck', newTab: false, linkType: 'custom' }, children: [text('deck sayfası')] },
          text('   '),
        ],
      },
      { tag: 'ul', type: 'list', start: 1, listType: 'bullet', version: 1, children: [{ type: 'listitem', value: 1, version: 1, children: [text('Kamelya')] }] },
      { type: 'table', version: 1, children: [{ type: 'tablerow', version: 1, children: [{ type: 'tablecell', headerState: 1, version: 1, children: [{ type: 'paragraph', version: 1, children: [text('Iroko')] }] }] }] },
    ],
  },
}

const guideTr = {
  title: 'Deck bakımı',
  excerpt: 'Yılda bir kez yağlayın.',
  body,
  faq: [{ id: 'tr-1', q: 'Ne sıklıkla?', a: 'Yılda bir.' }],
  seo: { title: 'Deck bakımı rehberi', description: null },
}

/** The structure with every text value blanked: what translation must never change. */
const skeleton = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(skeleton) : v && typeof v === 'object'
    ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'text' ? '<t>' : skeleton(x)]))
    : v

describe('translate segments: only Lexical text nodes and plain text fields go to the model', () => {
  it('collects each non-blank text node in document order plus the empty-target plain fields', () => {
    const segs = collectSegments(guideTr, {}, TRANSLATE_SPECS.guides)
    expect(segs.map((s) => s.text)).toEqual([
      'Deck bakımı',
      'Yılda bir kez yağlayın.',
      'Deck bakımı rehberi',
      "Deck'e ne zaman bakım gerekir?",
      'Emprenyeli çam ',
      'her yıl',
      'deck sayfası',
      'Kamelya',
      'Iroko',
      'Ne sıklıkla?',
      'Yılda bir.',
    ])
    expect(new Set(segs.map((s) => s.id)).size).toBe(segs.length)
  })

  it('never re-translates a field the target locale already has (human text wins)', () => {
    const segs = collectSegments(guideTr, { excerpt: 'Oil it once a year.', seo: { title: 'Deck care' } }, TRANSLATE_SPECS.guides)
    expect(segs.map((s) => s.text)).not.toContain('Yılda bir kez yağlayın.')
    expect(segs.map((s) => s.text)).not.toContain('Deck bakımı rehberi')
    expect(segs.map((s) => s.text)).toContain('Deck bakımı')
  })

  it('rebuilds the Lexical JSON exactly: same nodes, formats, link fields; only text values change', () => {
    const segs = collectSegments(guideTr, {}, TRANSLATE_SPECS.guides)
    const out = Object.fromEntries(segs.map((s) => [s.id, `EN:${s.text}`]))
    const data = applySegments(guideTr, {}, TRANSLATE_SPECS.guides, out)
    expect(skeleton(data.body)).toEqual(skeleton(body))
    const json = JSON.stringify(data.body)
    expect(json).toContain('"text":"EN:Kamelya"')
    expect(json).toContain('"text":"EN:her yıl","type":"text","style":"","detail":0,"format":1')
    expect(json).toContain('"url":"/tr/deck"') // link targets are not text: untouched
    expect(json).toContain('"text":"   "') // whitespace-only nodes are kept, not sent
    expect(body.root.children[2]!.children[0]).toEqual({ type: 'listitem', value: 1, version: 1, children: [text('Kamelya')] }) // source not mutated
  })

  it('fills plain fields, groups (keeping the target group’s other values) and arrays (new row ids)', () => {
    const segs = collectSegments(guideTr, { seo: { description: 'Kept', title: null } }, TRANSLATE_SPECS.guides)
    const out = Object.fromEntries(segs.map((s) => [s.id, `EN:${s.text}`]))
    const data = applySegments(guideTr, { seo: { description: 'Kept', title: null } }, TRANSLATE_SPECS.guides, out)
    expect(data.title).toBe('EN:Deck bakımı')
    expect(data.seo).toEqual({ description: 'Kept', title: 'EN:Deck bakımı rehberi' })
    expect(data.faq).toEqual([{ q: 'EN:Ne sıklıkla?', a: 'EN:Yılda bir.' }])
  })

  it('a target locale is missing when its title (categories: name) is empty', () => {
    expect(isMissing({ title: '' }, TRANSLATE_SPECS.guides)).toBe(true)
    expect(isMissing({ title: 'Deck care' }, TRANSLATE_SPECS.guides)).toBe(false)
    expect(isMissing({ name: null }, TRANSLATE_SPECS.categories)).toBe(true)
    expect(isMissing(null, TRANSLATE_SPECS.pages)).toBe(true)
  })

  it('an empty Lexical value on the target counts as empty (editor leaves an empty paragraph)', () => {
    const emptyBody = { root: { type: 'root', children: [{ type: 'paragraph', children: [] }] } }
    const segs = collectSegments({ title: 'x', body }, { body: emptyBody }, TRANSLATE_SPECS.pages)
    expect(segs.map((s) => s.text)).toContain('Kamelya')
  })
})

describe('translate scope guards', () => {
  it('isTranslatable: own keys only (no prototype keys, no other collections; regions are hand-written, decision 103; tags join, decision 102)', () => {
    for (const c of ['categories', 'projects', 'pages', 'guides', 'tags']) expect(isTranslatable(c)).toBe(true)
    for (const c of ['regions', 'users', 'media', 'ai-usage', 'constructor', '__proto__', 'toString', 'hasOwnProperty', ''])
      expect(isTranslatable(c), c).toBe(false)
  })

  it('leaves autolinks and inline code untouched: their text is a URL / code, not prose', () => {
    const doc = {
      root: { type: 'root', children: [{ type: 'paragraph', children: [
        { type: 'text', text: 'Bakın: ', format: 0 },
        { type: 'autolink', fields: { url: 'https://kefkenahsap.com' }, children: [{ type: 'text', text: 'kefkenahsap.com', format: 0 }] },
        { type: 'text', text: 'npm run build', format: 16 },
        { type: 'text', text: ' sonra', format: 0 },
      ] }] },
    }
    const segs = collectSegments({ title: 't', body: doc }, {}, TRANSLATE_SPECS.pages)
    expect(segs.map((s) => s.text)).toEqual(['t', 'Bakın: ', ' sonra'])
    const out = Object.fromEntries(segs.map((s) => [s.id, `EN:${s.text}`]))
    const json = JSON.stringify(applySegments({ title: 't', body: doc }, {}, TRANSLATE_SPECS.pages, out).body)
    expect(json).toContain('"text":"kefkenahsap.com"')
    expect(json).toContain('"text":"npm run build"')
    expect(json).toContain('"text":"EN: sonra"')
  })

  it('sourceChars: total characters a press would send', () => {
    expect(sourceChars([{ id: 'a', text: 'abc' }, { id: 'b', text: 'de' }])).toBe(5)
  })
})

describe('field texts (#303: what the provenance hashes)', () => {
  it('one string per spec field: plain text as is, Lexical as its text nodes, arrays as their translated keys', () => {
    const t = fieldTexts(guideTr, TRANSLATE_SPECS.guides)
    expect(Object.keys(t).sort()).toEqual(['body', 'excerpt', 'faq', 'seo.description', 'seo.title', 'title'])
    expect(t.title).toBe('Deck bakımı')
    expect(t['seo.description']).toBe('')
    expect(t.body).toBe(JSON.stringify(["Deck'e ne zaman bakım gerekir?", 'Emprenyeli çam ', 'her yıl', 'deck sayfası', '   ', 'Kamelya', 'Iroko']))
    expect(t.faq).toBe(JSON.stringify([['Ne sıklıkla?', 'Yılda bir.']]))
  })

  it('Payload row ids and Lexical formats do not count: a saved copy of the same text reads the same', () => {
    const saved = { ...guideTr, faq: [{ id: 'other-id', q: 'Ne sıklıkla?', a: 'Yılda bir.' }], body: JSON.parse(JSON.stringify(body).replace('"format":1', '"format":0')) }
    expect(fieldTexts(saved, TRANSLATE_SPECS.guides)).toEqual(fieldTexts(guideTr, TRANSLATE_SPECS.guides))
  })

  it('blank Lexical (an empty paragraph) and an empty array read as empty', () => {
    const t = fieldTexts({ title: 'x', body: { root: { type: 'root', children: [{ type: 'paragraph', children: [] }] } }, faq: [] }, TRANSLATE_SPECS.guides)
    expect(t.body).toBe('')
    expect(t.faq).toBe('')
  })
})

describe('onlyFields / clearFields (#303: rewrite only the planned fields)', () => {
  it('a spec limited to some fields collects only those, even when the target already has text', () => {
    const spec = onlyFields(TRANSLATE_SPECS.guides, ['excerpt', 'faq'])
    const segs = collectSegments(guideTr, {}, spec)
    expect(segs.map((s) => s.text)).toEqual(['Yılda bir kez yağlayın.', 'Ne sıklıkla?', 'Yılda bir.'])
    const out = Object.fromEntries(segs.map((s) => [s.id, `EN:${s.text}`]))
    expect(applySegments(guideTr, { title: 'Deck care', excerpt: 'Old' }, spec, out)).toEqual({
      excerpt: 'EN:Yılda bir kez yağlayın.',
      faq: [{ q: 'EN:Ne sıklıkla?', a: 'EN:Yılda bir.' }],
    })
  })

  it('clears text (keeping the group’s other values), Lexical and array fields', () => {
    const target = { seo: { title: 'Deck care', description: 'Kept' }, body, faq: [{ q: 'q', a: 'a' }] }
    expect(clearFields(target, TRANSLATE_SPECS.guides, ['seo.title', 'body', 'faq'])).toEqual({ seo: { title: null, description: 'Kept' }, body: null, faq: [] })
  })
})
