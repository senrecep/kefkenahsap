import { describe, expect, it } from 'vitest'

import { isHomeHeroPhoto } from './heroSwap'

const hero = (image: number) => ({ layout: [{ id: 'a', blockType: 'hero', image, slides: [] }] })

describe('isHomeHeroPhoto', () => {
  it('is true when the published or the latest draft homepage shows the photo as hero', async () => {
    const payload = { findGlobal: async ({ draft }: { draft: boolean }) => (draft ? hero(7) : hero(3)) }
    expect(await isHomeHeroPhoto(payload as never, 7)).toMatchObject({ ok: true, value: true })
    expect(await isHomeHeroPhoto(payload as never, 9)).toMatchObject({ ok: true, value: false })
  })

  it('turns a read failure into Hero.ReadFailed instead of throwing', async () => {
    const payload = { findGlobal: async () => { throw new Error('db down') }, logger: { error: () => {} } }
    const r = await isHomeHeroPhoto(payload as never, 7)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors[0]!.code).toBe('Hero.ReadFailed')
  })
})
