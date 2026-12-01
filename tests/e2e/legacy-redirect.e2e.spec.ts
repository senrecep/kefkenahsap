import { expect, test } from '@playwright/test'
import { getPayload } from 'payload'
import sharp from 'sharp'

import config from '../../src/payload.config.js'

// Single-hop legacy redirects (#32), against the seeded maps in src/lib/legacy/. `maxRedirects: 0` asserts the very first response.
const hop = (request: import('@playwright/test').APIRequestContext, url: string) =>
  request.get(url, { maxRedirects: 0 })

test('old WP page with trailing slash → /tr/<slug> in one 301', async ({ request }) => {
  const r = await hop(request, '/deck-ve-zeminler/')
  expect(r.status()).toBe(301)
  expect(new URL(r.headers().location, 'http://x').pathname).toBe('/tr/deck-ve-zeminler')
})

test('WP size variant of a known image → CDN original in one 301', async ({ request }) => {
  const r = await hop(request, '/wp-content/uploads/2018/09/1-1-400x400.jpg')
  expect(r.status()).toBe(301)
  expect(r.headers().location).toBe(`${process.env.MEDIA_PUBLIC_URL}/bahce-ahsap-deck-platformu-1.webp`)
})

test('old attachment page → its image page in one 301', async ({ request }) => {
  const r = await hop(request, '/deck-ve-zeminler/1-6/')
  expect(r.status()).toBe(301)
  expect(new URL(r.headers().location, 'http://x').pathname).toBe('/tr/galeri/bahce-ahsap-deck-platformu')
})

test('WP internals → 410', async ({ request }) => {
  expect((await hop(request, '/wp-login.php')).status()).toBe(410)
})

test('unknown WP upload (Turkish characters, encoded) → 410', async ({ request }) => {
  const r = await hop(request, '/wp-content/uploads/2021/02/kap%C4%B1dolap2.jpeg')
  expect(r.status()).toBe(410)
})

test('new URL with trailing slash → one 308 to the canonical path', async ({ request }) => {
  const r = await hop(request, '/tr/')
  expect(r.status()).toBe(308)
  expect(new URL(r.headers().location, 'http://x').pathname).toBe('/tr')
})

// #279 (decision 71): after the admin deletes an old WP photo for good, its upload and attachment URLs reach its
// category page in one 301. The proxy refreshes its tombstone list every 30 s, hence the poll.
test('deleted for good: old upload and attachment URLs → /tr/<category> in one 301', async ({ request }) => {
  test.setTimeout(90_000)
  const payload = await getPayload({ config })
  const run = Date.now()
  const seedKey = 'korkuluk-ve-cit/11882343_1009808595730406_176508733124819445_o-1.webp'
  const user = { email: `tomb-${run}@local.test`, password: `tomb-${run}`, role: 'admin' as const }
  await payload.create({ collection: 'users', data: user })
  const cat = await payload.create({ collection: 'categories', locale: 'tr', data: { name: `E2E Korkuluk ${run}`, slug: `e2e-korkuluk-${run}`, _status: 'published' } })
  const data = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 120, g: 90, b: 60 } } }).webp().toBuffer()
  const m = await payload.create({
    collection: 'media',
    locale: 'tr',
    data: { seedKey, seoFilename: `e2e-korkuluk-${run}`, alt: 'Ahşap korkuluk', status: 'approved', category: cat.id },
    file: { data, mimetype: 'image/webp', name: `e2e-korkuluk-${run}.webp`, size: data.length },
    context: { skipAi: true },
  })
  try {
    const { token } = await (await request.post('/api/users/login', { data: { email: user.email, password: user.password } })).json()
    expect((await request.delete(`/api/media/${m.id}`, { headers: { Authorization: `JWT ${token}` } })).status()).toBe(200)
    for (const url of ['/wp-content/uploads/2015/09/11882343_1009808595730406_176508733124819445_o-1-300x200.jpg', '/korkuluk-ve-cit/11882343_1009808595730406_176508733124819445_o-4/']) {
      await expect
        .poll(async () => {
          const r = await hop(request, url)
          return `${r.status()} ${new URL(r.headers().location ?? '/', 'http://x').pathname}`
        }, { timeout: 45_000, intervals: [1_000] })
        .toBe(`301 /tr/e2e-korkuluk-${run}`)
    }
  } finally {
    await payload.delete({ collection: 'media', id: m.id, trash: true }).catch(() => {})
    await payload.delete({ collection: 'legacy-tombstones', where: { seedKey: { equals: seedKey } } })
    await payload.delete({ collection: 'categories', id: cat.id })
    await payload.delete({ collection: 'users', where: { email: { equals: user.email } } })
  }
})
