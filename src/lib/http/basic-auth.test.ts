import { describe, expect, it } from 'vitest'

import { isAuthorized, isInternalToken } from './basic-auth'

// "kefken:dev-pass" base64 = a2Vma2VuOmRldi1wYXNz (computed with `printf kefken:dev-pass | base64`)
describe('basic auth gate', () => {
  it('lets everything through when no credentials are configured', () => {
    expect(isAuthorized(null, undefined)).toBe(true)
    expect(isAuthorized(null, '')).toBe(true)
  })

  it('lets everything through when the gate is switched off on purpose ("off")', () => {
    expect(isAuthorized(null, 'off')).toBe(true)
    expect(isAuthorized(null, 'OFF')).toBe(false) // exact value only; anything else is a credential
  })

  it('accepts the configured user:password', () => {
    expect(isAuthorized('Basic a2Vma2VuOmRldi1wYXNz', 'kefken:dev-pass')).toBe(true)
  })

  it('rejects a missing, malformed or wrong header', () => {
    expect(isAuthorized(null, 'kefken:dev-pass')).toBe(false)
    expect(isAuthorized('Bearer a2Vma2VuOmRldi1wYXNz', 'kefken:dev-pass')).toBe(false)
    expect(isAuthorized('Basic %%%', 'kefken:dev-pass')).toBe(false)
    expect(isAuthorized('Basic a2Vma2VuOndyb25n', 'kefken:dev-pass')).toBe(false) // kefken:wrong
  })
})

describe('basic auth gate: comparison', () => {
  it('handles UTF-8 passwords', () => {
    // printf 'kefken:şifre' | base64 → a2Vma2VuOsWfaWZyZQ==
    expect(isAuthorized('Basic a2Vma2VuOsWfaWZyZQ==', 'kefken:şifre')).toBe(true)
  })
  it('rejects a prefix of the expected credential', () => {
    expect(isAuthorized('Basic a2Vma2Vu', 'kefken:dev-pass')).toBe(false) // "kefken"
  })
})

describe('internal token (#279: the proxy reading /api/media/tombstones)', () => {
  it('accepts only the exact configured token', () => {
    expect(isInternalToken('s3cret', 's3cret')).toBe(true)
    expect(isInternalToken('s3cret ', 's3cret')).toBe(false)
    expect(isInternalToken(null, 's3cret')).toBe(false)
  })
  it('refuses everything when no token is configured, even an empty header', () => {
    expect(isInternalToken('', '')).toBe(false)
    expect(isInternalToken('', undefined)).toBe(false)
  })
})
