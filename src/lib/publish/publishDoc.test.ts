// #265 grep test: outside publishDoc, no code in src/ publishes with an update call (PLAN §15.3).
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(__dirname, '../..')
// Files allowed to publish from an update call, with the reason.
const ALLOWED: Record<string, string> = {
  'lib/publish/publishDoc.ts': 'the seam itself',
  // The Homepage global always publishes every language (no per-locale drafts to protect); it stops on a pending draft.
  'lib/home/heroSwap.ts': 'decision 70 hero swap of the Homepage global (#278)',
}
const PUBLISHES = /draft:\s*false|_status:\s*['"]published['"]|publishSpecificLocale/

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    if (e.isDirectory()) return files(p)
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : []
  })

/** The argument text of every `.update(` / `.updateGlobal(` call (balanced parentheses). */
function updateCalls(source: string): string[] {
  const out: string[] = []
  for (const m of source.matchAll(/\.update(?:Global)?\(/g)) {
    let depth = 0
    for (let i = m.index + m[0].length - 1; i < source.length; i++) {
      if (source[i] === '(') depth++
      else if (source[i] === ')' && --depth === 0) {
        out.push(source.slice(m.index, i + 1))
        break
      }
    }
  }
  return out
}

describe('publishing goes through publishDoc', () => {
  it('updateCalls finds a nested call and its arguments', () => {
    const src = "await payload.update({ collection: 'guides', data: f({ a: 1 }), draft: false })\nx.updateGlobal({ slug: 'h' })"
    expect(updateCalls(src)).toEqual([".update({ collection: 'guides', data: f({ a: 1 }), draft: false })", ".updateGlobal({ slug: 'h' })"])
  })

  // shortcut: a bare update() with no `draft` on a drafts collection also publishes every language and is not caught
  // here, nor are arguments built elsewhere and spread in; the editor guard (src/access/publish.ts) still limits users.
  it('no update call in src/ publishes except the allowed files', () => {
    const offenders = files(SRC)
      .filter((f) => !ALLOWED[relative(SRC, f)])
      .flatMap((f) => updateCalls(readFileSync(f, 'utf8')).filter((c) => PUBLISHES.test(c)).map((c) => `${relative(SRC, f)}: ${c.slice(0, 80)}`))
    expect(offenders).toEqual([])
  })

  it('the allow list has no stale entries', () => {
    const present = new Set(files(SRC).map((f) => relative(SRC, f)))
    expect(Object.keys(ALLOWED).filter((f) => !present.has(f))).toEqual([])
  })
})
