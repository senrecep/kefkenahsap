import { describe, expect, it } from 'vitest'

import { heroPhotoIds, swapHero } from './hero'

const layout = [
  { id: 'h', blockType: 'hero', image: 7, mobileImage: 8, slides: [7, 9], heading: 'Başlık' },
  { id: 'f', blockType: 'faq', image: 7 },
]

describe('heroPhotoIds', () => {
  it("the hero blocks' image and mobileImage only, never their slides or other blocks (decision 91)", () => {
    expect(heroPhotoIds(layout)).toEqual([7, 8])
    expect(heroPhotoIds([{ blockType: 'hero', image: { id: 3 }, mobileImage: null, slides: [4] }])).toEqual([3])
    expect(heroPhotoIds(null)).toEqual([])
  })
})

describe('swapHero', () => {
  it('replaces the photo in image and mobileImage where it is, and nothing else', () => {
    const r = swapHero(layout, 7, 20)
    expect(r.ok && r.value).toEqual({
      layout: [{ id: 'h', blockType: 'hero', image: 20, mobileImage: 8, slides: [7, 9], heading: 'Başlık' }, layout[1]],
      fields: ['image'],
    })
    const both = swapHero([{ id: 'h', blockType: 'hero', image: 7, mobileImage: 7 }], 7, 20)
    expect(both.ok && both.value.fields).toEqual(['image', 'mobileImage'])
  })

  it('fails when the photo is not the hero photo (a slide does not count)', () => {
    const r = swapHero(layout, 9, 20)
    expect(r.ok).toBe(false)
    expect(!r.ok && r.errors[0]!.code).toBe('Hero.NotHero')
  })
})
