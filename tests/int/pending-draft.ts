// #265: the check every publish path carries (PLAN §15.3): an EN AI draft waiting for review stays off the public site.
import { expect } from 'vitest'
import type { Payload } from 'payload'

import { routing } from '@/i18n/routing'

const tr = routing.defaultLocale
const other = routing.locales.find((l) => l !== tr)!

/** A published TR guide with a pending draft in another language. `publish(id)` runs the path under test. Returns the id. */
export async function expectPendingDraftStaysHidden(payload: Payload, publish: (id: number) => Promise<unknown>, cleanup: number[]) {
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const g = await payload.create({ collection: 'guides', locale: tr, data: { title: `Bekleyen ${stamp}`, _status: 'published' } })
  cleanup.push(g.id)
  await payload.update({ collection: 'guides', id: g.id, locale: other, draft: true, data: { title: `[${other}] AI ${stamp}` } })

  await publish(g.id)

  const pub = await payload.find({ collection: 'guides', locale: other, fallbackLocale: false, draft: false, overrideAccess: false, depth: 0, where: { id: { equals: g.id } } })
  expect(pub.docs[0]?.title ?? null).toBeNull()
  return g.id
}
