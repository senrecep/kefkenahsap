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
