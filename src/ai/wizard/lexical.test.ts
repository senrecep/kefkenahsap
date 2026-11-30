import { describe, expect, it } from 'vitest'

import config from '@/payload.config'
import { wizardGuideBody, wizardGuideEditorConfig, wizardGuideMarkdown } from './lexical'

type N = { type: string; relationTo?: string; value?: unknown; text?: string; children?: N[] }
const types = (nodes: N[]): unknown[] => nodes.map((n) => (n.children?.length ? [n.type, types(n.children)] : n.type))

describe('wizard guide Markdown ⇄ Lexical (#295)', async () => {
  const editorConfig = await wizardGuideEditorConfig(await config)
  const ok = new Set([7, 12])

  it('a GFM table becomes a table node; an allowed photo an upload node', () => {
    const md = '## Karşılaştırma\n\n| Tür | Bakım |\n| --- | --- |\n| İroko | Yılda bir |\n\n![media:12]()'
    const body = wizardGuideBody(editorConfig, md, ok)
    const [heading, table, upload] = body.root.children as N[]
    expect(heading).toMatchObject({ type: 'heading', tag: 'h2' })
    expect(types([table!])).toEqual([['table', [['tablerow', [['tablecell', [['paragraph', ['text']]]], ['tablecell', [['paragraph', ['text']]]]]], ['tablerow', [['tablecell', [['paragraph', ['text']]]], ['tablecell', [['paragraph', ['text']]]]]]]]])
    expect(upload).toMatchObject({ type: 'upload', relationTo: 'media', value: 12 })
  })

  it('a photo that is not allowed leaves no upload node', () => {
    const body = wizardGuideBody(editorConfig, 'Metin.\n\n![media:99]()\n\n| A |\n| --- |\n| ![media:98]() |', ok)
    expect(JSON.stringify(body)).not.toContain('"upload"')
  })

  it('an injected placeholder assembled from leftovers yields no upload', () => {
    for (const md of ['!![media:99]()[media:666]()', '!![x](y)[[media:666](z)]()']) expect(JSON.stringify(wizardGuideBody(editorConfig, md, ok))).not.toContain('"upload"')
  })

  it('features outside the wizard allowlist stay text (no H1, no quote)', () => {
    const body = wizardGuideBody(editorConfig, '# Büyük\n\n> alıntı', ok)
    expect((body.root.children as N[]).map((n) => n.type)).toEqual(['paragraph', 'paragraph'])
  })

  it('round trip: Lexical → Markdown → Lexical keeps the structure', () => {
    const md = '## Bakım\n\nDüz **kalın** ve *eğik*.\n\n- bir\n- iki\n\n1. ilk\n2. ikinci\n\n### Tablo\n\n| Tür | Bakım |\n| --- | --- |\n| İroko | Yılda bir |\n\n![media:7]()'
    const first = wizardGuideBody(editorConfig, md, ok)
    const back = wizardGuideBody(editorConfig, wizardGuideMarkdown(editorConfig, first), ok)
    // Upload nodes get a fresh random id on every import; everything else must match.
    const noIds = (b: unknown) => JSON.parse(JSON.stringify(b, (k, v) => (k === 'id' ? undefined : v)))
    expect(noIds(back.root.children)).toEqual(noIds(first.root.children))
    expect(JSON.stringify(first)).toContain('"upload"')
  })
})
