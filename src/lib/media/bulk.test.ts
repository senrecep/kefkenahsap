import { describe, expect, it } from 'vitest'
import { Result } from 'tsentials/result'

import { checkApprovable, parseBulk } from './bulk'

const codes = (r: Result<unknown>) => (Result.isFailure(r) ? r.errors.map((e) => e.code) : [])
const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1)

describe('parseBulk (#285: one endpoint, at most 50 targets, karar 89)', () => {
  it('accepts approve, approveReady and hide with up to 50 ids, deduplicated', () => {
    expect(parseBulk({ action: 'approve', ids: [3, 1, 3] })).toEqual(Result.success({ action: 'approve', ids: [3, 1] }))
    expect(parseBulk({ action: 'approveReady', ids: ids(50) })).toEqual(Result.success({ action: 'approveReady', ids: ids(50) }))
    expect(parseBulk({ action: 'hide', ids: ['7'] })).toEqual(Result.success({ action: 'hide', ids: [7] }))
  })

  it('#286: accepts trash and restore (Payload\'s own trash path, decision 96)', () => {
    expect(parseBulk({ action: 'trash', ids: [2, 2, 5] })).toEqual(Result.success({ action: 'trash', ids: [2, 5] }))
    expect(parseBulk({ action: 'restore', ids: ['4'] })).toEqual(Result.success({ action: 'restore', ids: [4] }))
    expect(codes(parseBulk({ action: 'trash', ids: ids(51) }))).toEqual(['Media.BulkTooMany'])
  })

  it('rejects 51 targets', () => {
    expect(codes(parseBulk({ action: 'approve', ids: ids(51) }))).toEqual(['Media.BulkTooMany'])
  })

  it('rejects no targets, a malformed id and an unknown action', () => {
    expect(codes(parseBulk({ action: 'approve', ids: [] }))).toEqual(['Media.BulkEmpty'])
    expect(codes(parseBulk({ action: 'approve' }))).toEqual(['Media.BulkEmpty'])
    expect(codes(parseBulk({ action: 'approve', ids: [1, '../2'] }))).toEqual(['Media.BulkBadId'])
    expect(codes(parseBulk({ action: 'approve', ids: [0] }))).toEqual(['Media.BulkBadId'])
    expect(codes(parseBulk({ action: 'delete', ids: [1] }))).toEqual(['Media.BulkBadAction'])
    expect(codes(parseBulk(null))).toEqual(['Media.BulkBadAction'])
  })

  it('a category move needs a valid category id', () => {
    expect(parseBulk({ action: 'category', ids: [1], category: 4 })).toEqual(Result.success({ action: 'category', ids: [1], category: 4 }))
    expect(codes(parseBulk({ action: 'category', ids: [1] }))).toEqual(['Media.BulkCategoryRequired'])
    expect(codes(parseBulk({ action: 'category', ids: [1], category: 'x' }))).toEqual(['Media.BulkCategoryRequired'])
  })
})

describe('checkApprovable (karar 77: "Tümünü onayla" only for photos whose AI text is ready)', () => {
  const ready = { status: 'pending' as const, alt: 'Bahçede iroko deck', aiSuggestion: { at: '2026-11-30T10:00:00Z' } }

  it('a pending photo with Turkish alt text and a finished AI suggestion is approvable either way', () => {
    expect(Result.isSuccess(checkApprovable(ready, { onlyReady: true }))).toBe(true)
    expect(Result.isSuccess(checkApprovable(ready, { onlyReady: false }))).toBe(true)
    expect(Result.isSuccess(checkApprovable({ ...ready, status: 'hidden' }, { onlyReady: true }))).toBe(true)
  })

  it('skips a photo without Turkish alt text, with the publish rule as the reason', () => {
    expect(codes(checkApprovable({ ...ready, alt: '  ' }, { onlyReady: true }))).toEqual(['Media.AltRequired'])
    expect(codes(checkApprovable({ ...ready, alt: null }, { onlyReady: false }))).toEqual(['Media.AltRequired'])
  })

  it('"Tümünü onayla" skips a photo without an AI suggestion (tagImage writes aiSuggestion last); a chosen one is not', () => {
    const typed = { status: 'pending' as const, alt: 'Elle yazıldı', aiSuggestion: null }
    const skipped = checkApprovable(typed, { onlyReady: true })
    expect(codes(skipped)).toEqual(['Media.NoAiSuggestion'])
    // Hand-typed, AI failed or still running: one neutral reason, never "henüz" (it may never come).
    expect(Result.isFailure(skipped) && skipped.errors[0]!.description).toBe('Yapay zekâ önerisi yok; kendi kartından onaylayın.')
    expect(Result.isSuccess(checkApprovable(typed, { onlyReady: false }))).toBe(true)
  })

  it('skips a photo that is already on the site', () => {
    expect(codes(checkApprovable({ ...ready, status: 'approved' }, { onlyReady: false }))).toEqual(['Media.AlreadyApproved'])
  })
})
