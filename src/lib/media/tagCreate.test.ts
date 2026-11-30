import { describe, expect, it } from 'vitest'
import { Maybe } from 'tsentials/maybe'

import { findSimilarTag, parseNewTag, suggestedTagChips, tagSaveFailure } from './tagCreate'
import type { TagRef } from './taxonomy'

const TAGS: TagRef[] = [
  { id: 1, axis: 'type', slug: 'deck', name: 'Deck' },
  { id: 3, axis: 'setting', slug: 'bahce', name: 'Bahçe' },
  { id: 5, axis: 'wood', slug: 'emprenyeli-cam', name: 'Emprenyeli çam' },
  { id: 6, axis: 'finish', slug: 'dogal', name: 'Doğal ton' },
  { id: 8, axis: 'stage', slug: 'oncesi', name: 'Öncesi' },
  { id: 11, axis: 'setting', slug: 'isik', name: 'Işık' },
]
const tag = (id: number) => TAGS.find((t) => t.id === id)!

describe('findSimilarTag', () => {
  it('finds a tag whatever the case and the Turkish letters (same slug)', () => {
    expect(findSimilarTag('BAHÇE', TAGS)).toEqual(Maybe.some(tag(3)))
    expect(findSimilarTag('bahce', TAGS)).toEqual(Maybe.some(tag(3)))
    expect(findSimilarTag('  Emprenyeli Çam ', TAGS)).toEqual(Maybe.some(tag(5)))
    // Dotted/dotless I: "IŞIK" lowercases the Turkish way to "ışık" → isik.
    expect(findSimilarTag('IŞIK', TAGS)).toEqual(Maybe.some(tag(11)))
    expect(findSimilarTag('ışık', TAGS)).toEqual(Maybe.some(tag(11)))
  })

  it('matches on the stored slug even when the name differs ("doğal" vs "Doğal ton", slug dogal)', () => {
    expect(findSimilarTag('doğal', TAGS)).toEqual(Maybe.some(tag(6)))
  })

  it('matches across axes: the slug is unique for the whole collection', () => {
    expect(findSimilarTag('deck', TAGS.filter((t) => t.axis !== 'setting'))).toEqual(Maybe.some(tag(1)))
  })

  it('finds nothing for a new name or an empty one', () => {
    expect(findSimilarTag('Havuz kenarı', TAGS)).toEqual(Maybe.none())
    expect(findSimilarTag('Bahçe kenarı', TAGS)).toEqual(Maybe.none())
    expect(findSimilarTag('   ', TAGS)).toEqual(Maybe.none())
  })
})

const suggestion = (tags: Record<string, string[]>) => ({ promptVersion: 'tagImage@4', tags: { type: [], wood: [], setting: [], finish: [], stage: [], ...tags } })

describe('suggestedTagChips', () => {
  it('turns suggested names without a tag into create chips, with their axis', () => {
    expect(suggestedTagChips(suggestion({ setting: ['havuz kenarı', 'bahçe'], wood: ['iroko'] }), TAGS, [])).toEqual([
      { axis: 'setting', name: 'havuz kenarı' },
      { axis: 'wood', name: 'iroko' },
    ])
  })

  it('offers the similar existing tag instead of a duplicate', () => {
    expect(suggestedTagChips(suggestion({ finish: ['doğal'] }), TAGS, [])).toEqual([{ axis: 'finish', name: 'doğal', existing: tag(6) }])
  })

  it('drops a similar tag the photo already has, stage values, duplicates and a malformed suggestion', () => {
    expect(suggestedTagChips(suggestion({ finish: ['doğal'], stage: ['before', 'finished'], setting: ['Havuz', 'havuz'] }), TAGS, [6])).toEqual([
      { axis: 'setting', name: 'Havuz' },
    ])
    expect(suggestedTagChips(null, TAGS, [])).toEqual([])
    expect(suggestedTagChips({ promptVersion: 'tagImage@1', tags: { setting: ['havuz'] } }, TAGS, [])).toEqual([])
  })
})

describe('parseNewTag', () => {
  it('trims the name and other-language names and drops empty ones', () => {
    expect(parseNewTag({ name: ' Havuz kenarı ', axis: 'setting', names: { en: ' Poolside ', de: '' }, mediaId: '12' })).toEqual(
      expect.objectContaining({ ok: true, value: { name: 'Havuz kenarı', axis: 'setting', names: { en: 'Poolside' }, mediaId: 12 } }),
    )
    expect(parseNewTag({ name: 'Iroko', axis: 'wood' })).toEqual(expect.objectContaining({ ok: true, value: { name: 'Iroko', axis: 'wood', names: {} } }))
  })

  it('refuses a missing name, an unknown axis, the Turkish name among the others, an unknown locale and a bad photo id', () => {
    const code = (body: unknown) => {
      const r = parseNewTag(body)
      return r.ok ? 'ok' : r.errors[0]!.code
    }
    expect(code({ name: '  ', axis: 'wood' })).toBe('Tag.NameRequired')
    expect(code({ name: 'x'.repeat(61), axis: 'wood' })).toBe('Tag.NameTooLong')
    expect(code({ name: 'Iroko', axis: 'colour' })).toBe('Tag.BadAxis')
    expect(code({ name: 'Iroko', axis: 'wood', names: { tr: 'Iroko' } })).toBe('Tag.BadLocale')
    expect(code({ name: 'Iroko', axis: 'wood', names: { xx: 'Iroko' } })).toBe('Tag.BadLocale')
    expect(code({ name: 'Iroko', axis: 'wood', names: { en: 5 } })).toBe('Tag.BadLocale')
    expect(code({ name: 'Iroko', axis: 'wood', mediaId: -1 })).toBe('Tag.BadMedia')
  })
})

describe('tagSaveFailure (the admin is Turkish-only)', () => {
  it('passes through only a hook\'s public Turkish error (publicError carries the field)', () => {
    const hook = Object.assign(new Error('Önce yeni ana sayfa fotoğrafı seçin.'), { name: 'APIError', status: 400, data: { field: 'deletedAt' } })
    expect(tagSaveFailure(hook)).toEqual({ status: 400, code: 'Tag.Refused', message: 'Önce yeni ana sayfa fotoğrafı seçin.' })
  })
  it('a unique clash is the fixed clash text', () => {
    expect(tagSaveFailure(Object.assign(new Error('The following field is invalid: slug'), { name: 'ValidationError', status: 400 }))).toEqual({
      status: 400,
      code: 'Tag.Clash',
      message: 'Bu ad başka bir etikette kullanılıyor; farklı bir ad yazın.',
    })
  })
  it('Payload\'s English Forbidden / NotFound never reach the admin', () => {
    const forbidden = Object.assign(new Error('You are not allowed to perform this action.'), { name: 'Forbidden', status: 403 })
    const notFound = Object.assign(new Error('Not Found'), { name: 'NotFound', status: 404 })
    expect(tagSaveFailure(forbidden)).toEqual({ status: 403, code: 'Tag.Refused', message: 'Bu işlem için yetkiniz yok.' })
    expect(tagSaveFailure(notFound)).toEqual({ status: 404, code: 'Tag.Refused', message: 'Fotoğraf ya da etiket bulunamadı; silinmiş olabilir.' })
    expect(tagSaveFailure(Object.assign(new Error('Bad thing'), { status: 409 }))).toEqual({ status: 409, code: 'Tag.Refused', message: 'Etiket kaydedilemedi. Tekrar deneyin.' })
  })
  it('anything else is a 500 with the fixed text', () => {
    expect(tagSaveFailure(new Error('connection reset'))).toEqual({ status: 500, code: 'Tag.SaveFailed', message: 'Etiket kaydedilemedi. Tekrar deneyin.' })
  })
})
