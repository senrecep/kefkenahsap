import { describe, expect, it } from 'vitest'
import { Maybe } from 'tsentials/maybe'

import { findSimilarTag, parseNewTag, suggestedTagChips } from './tagCreate'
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
