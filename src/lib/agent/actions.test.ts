// #305 (decision 79): an agent card is a pending record; "Evet" checks owner, status, expiry and the args hash.
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import { argsHash, checkConfirm, expiresAt, parseToolArgs } from './actions'

const hashOf = (s: string) => createHash('sha256').update(s).digest('hex')

describe('argsHash', () => {
  it('is the sha256 of {args, tool} with object keys sorted at every level', () => {
    // Hand-written canonical form: keys a→z, arrays keep their order.
    expect(argsHash('trashDocs', { ids: [3, 1], collection: 'media' })).toBe(hashOf('{"args":{"collection":"media","ids":[3,1]},"tool":"trashDocs"}'))
  })

  it('ignores key order (jsonb does not keep it) but not values, array order or the tool', () => {
    const h = argsHash('publish', { collection: 'guides', ids: [1, 2], locale: 'tr' })
    expect(argsHash('publish', { locale: 'tr', ids: [1, 2], collection: 'guides' })).toBe(h)
    expect(argsHash('publish', { collection: 'guides', ids: [1, 3], locale: 'tr' })).not.toBe(h)
    expect(argsHash('publish', { collection: 'guides', ids: [2, 1], locale: 'tr' })).not.toBe(h)
    expect(argsHash('trashDocs', { collection: 'guides', ids: [1, 2], locale: 'tr' })).not.toBe(h)
  })
})

describe('expiresAt', () => {
  it('is 10 minutes after now', () => {
    expect(expiresAt(new Date('2026-12-01T10:00:00.000Z')).toISOString()).toBe('2026-12-01T10:10:00.000Z')
  })
})

describe('parseToolArgs', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1)

  it('accepts up to 50 targets and refuses 51 (decision 89)', () => {
    expect(parseToolArgs('trashDocs', { collection: 'media', ids: ids(50) }).ok).toBe(true)
    const r = parseToolArgs('trashDocs', { collection: 'media', ids: ids(51) })
    expect(!r.ok && r.errors[0]?.code).toBe('Agent.TooManyTargets')
  })

  it('drops repeated ids', () => {
    const r = parseToolArgs('restoreFromTrash', { collection: 'media', ids: [4, 4, 5] })
    expect(r.ok && r.value.args).toEqual({ collection: 'media', ids: [4, 5] })
  })

  it('refuses an unknown tool, a collection without that tool, extra keys and a publish without a language', () => {
    for (const [tool, args] of [
      ['deleteForever', { collection: 'media', ids: [1] }],
      ['trashDocs', { collection: 'users', ids: [1] }],
      ['trashDocs', { collection: 'media', ids: [1], data: { _status: 'published' } }],
      ['trashDocs', { collection: 'media', ids: [] }],
      ['publish', { collection: 'guides', ids: [1] }],
      ['publish', { collection: 'media', ids: [1], locale: 'tr' }],
      ['publish', { collection: 'guides', ids: [1], locale: 'all' }],
    ] as const) {
      const r = parseToolArgs(tool, args)
      expect(r.ok, `${tool} ${JSON.stringify(args)}`).toBe(false)
      expect(!r.ok && r.errors[0]?.code).toBe('Agent.BadArgs')
    }
  })
})

describe('checkConfirm', () => {
  const now = new Date('2026-12-01T10:05:00.000Z')
  const args = { collection: 'guides', ids: [7], locale: 'tr' }
  const action = { user: 5, status: 'pending', tool: 'publish', args, argsHash: argsHash('publish', args), expiresAt: '2026-12-01T10:10:00.000Z' }
  const code = (r: ReturnType<typeof checkConfirm>) => (r.ok ? 'ok' : r.errors[0]!.code)

  it('passes the owner of a pending, unexpired, unchanged card and returns the parsed args', () => {
    const r = checkConfirm(action, { userId: 5, now })
    expect(r.ok && r.value).toEqual({ tool: 'publish', args })
    expect(code(checkConfirm({ ...action, user: { id: 5 } }, { userId: 5, now }))).toBe('ok')
  })

  it('refuses another user first, before saying anything about the card', () => {
    expect(code(checkConfirm({ ...action, status: 'executed' }, { userId: 6, now }))).toBe('Agent.NotYours')
  })

  it('refuses a card that is no longer pending', () => {
    for (const status of ['executed', 'rejected', 'failed', 'expired']) expect(code(checkConfirm({ ...action, status }, { userId: 5, now }))).toBe('Agent.NotPending')
  })

  it('refuses at and after expiresAt', () => {
    expect(code(checkConfirm(action, { userId: 5, now: new Date('2026-12-01T10:10:00.000Z') }))).toBe('Agent.Expired')
  })

  it('refuses changed args or a changed tool', () => {
    expect(code(checkConfirm({ ...action, args: { ...args, ids: [8] } }, { userId: 5, now }))).toBe('Agent.ArgsChanged')
    expect(code(checkConfirm({ ...action, tool: 'trashDocs' }, { userId: 5, now }))).toBe('Agent.ArgsChanged')
  })
})

// #309: the card tools. Expected sets come from the issue, decision 91 (regions closed to AI), decision 76 (a tag is
// made by a human touch, so it is a card) and #307's allow-list (media writes: title, alt, caption, category, tags, project).
describe('parseToolArgs: #309 card tools', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1)
  const ok = (tool: string, args: unknown) => {
    const r = parseToolArgs(tool, args)
    if (!r.ok) throw new Error(`${tool}: ${r.errors[0]!.description}`)
    return r.value.args
  }
  const code = (tool: string, args: unknown) => {
    const r = parseToolArgs(tool, args)
    return r.ok ? 'ok' : r.errors[0]!.code
  }

  it('trash and restore take every collection with a trash the agent may touch, never regions or closed ones', () => {
    for (const collection of ['media', 'tags', 'references', 'categories', 'projects', 'guides', 'pages']) {
      expect(code('trashDocs', { collection, ids: [1] }), collection).toBe('ok')
      expect(code('restoreFromTrash', { collection, ids: [1] }), collection).toBe('ok')
    }
    for (const collection of ['regions', 'users', 'leads', 'email-templates', 'agent-actions']) {
      expect(code('trashDocs', { collection, ids: [1] }), collection).toBe('Agent.BadArgs')
      expect(code('restoreFromTrash', { collection, ids: [1] }), collection).toBe('Agent.BadArgs')
    }
  })

  it('publish and unpublish take only the drafted collections the agent may touch (not regions)', () => {
    for (const collection of ['categories', 'projects', 'guides', 'pages']) {
      expect(code('publish', { collection, ids: [1], locale: 'tr' }), collection).toBe('ok')
      expect(code('unpublish', { collection, ids: [1] }), collection).toBe('ok')
    }
    for (const collection of ['regions', 'media', 'tags', 'references']) {
      expect(code('publish', { collection, ids: [1], locale: 'tr' }), collection).toBe('Agent.BadArgs')
      expect(code('unpublish', { collection, ids: [1] }), collection).toBe('Agent.BadArgs')
    }
  })

  it('the photo tools take photo ids; setCategory one category, addTags a tag list (repeats dropped)', () => {
    expect(ok('approveMedia', { ids: [3, 3, 4] })).toEqual({ ids: [3, 4] })
    expect(ok('setCategory', { ids: [3], category: 9 })).toEqual({ ids: [3], category: 9 })
    expect(ok('addTags', { ids: [3], tags: [5, 5, 6] })).toEqual({ ids: [3], tags: [5, 6] })
    expect(code('setCategory', { ids: [3] })).toBe('Agent.BadArgs')
    expect(code('addTags', { ids: [3], tags: [] })).toBe('Agent.BadArgs')
    expect(code('approveMedia', { ids: [3], collection: 'media' })).toBe('Agent.BadArgs')
  })

  it('updateMediaFields keeps only the allow-listed photo fields and refuses a write with none left', () => {
    expect(ok('updateMediaFields', { ids: [3], data: { alt: 'Meşe deck', status: 'approved', deletedAt: null, featured: true } })).toEqual({ ids: [3], data: { alt: 'Meşe deck' } })
    expect(code('updateMediaFields', { ids: [3], data: { status: 'approved' } })).toBe('Agent.BadArgs')
  })

  it('updateMediaFields writes text only: tags, category and project have their own cards (add-only tags, server-read names)', () => {
    expect(ok('updateMediaFields', { ids: [3], data: { title: 'a', caption: 'b', tags: [5], category: 9, project: 2 } })).toEqual({ ids: [3], data: { title: 'a', caption: 'b' } })
    expect(code('updateMediaFields', { ids: [3], data: { tags: [5], category: 9 } })).toBe('Agent.BadArgs')
  })

  it('createTag takes a Turkish name, an axis and confirmed other-language names; no ids', () => {
    expect(ok('createTag', { name: '  Teras ', axis: 'setting', names: { en: 'Terrace' } })).toEqual({ name: 'Teras', axis: 'setting', names: { en: 'Terrace' } })
    expect(code('createTag', { name: '', axis: 'setting' })).toBe('Agent.BadArgs')
    expect(code('createTag', { name: 'Teras', axis: 'color' })).toBe('Agent.BadArgs')
    expect(code('createTag', { name: 'Teras', axis: 'setting', names: { tr: 'x' } })).toBe('Agent.BadArgs')
  })

  it('refuses 51 targets on every tool that takes ids (decision 89)', () => {
    const extra: Record<string, object> = {
      trashDocs: { collection: 'media' },
      restoreFromTrash: { collection: 'guides' },
      publish: { collection: 'guides', locale: 'tr' },
      unpublish: { collection: 'guides' },
      approveMedia: {},
      setCategory: { category: 1 },
      addTags: { tags: [1] },
      updateMediaFields: { data: { alt: 'x' } },
    }
    for (const [tool, rest] of Object.entries(extra)) {
      expect(code(tool, { ...rest, ids: ids(50) }), tool).toBe('ok')
      expect(code(tool, { ...rest, ids: ids(51) }), tool).toBe('Agent.TooManyTargets')
    }
  })

  it('a stored card parses back to the same args (the hash covers exactly what runs)', () => {
    for (const [tool, args] of [
      ['updateMediaFields', { ids: [2, 2], data: { caption: 'x', slug: 'y' } }],
      ['createTag', { name: ' Teras', axis: 'setting' }],
      ['addTags', { ids: [1], tags: [4, 4] }],
    ] as const) {
      const first = ok(tool, args)
      expect(ok(tool, first)).toEqual(first)
    }
  })
})
