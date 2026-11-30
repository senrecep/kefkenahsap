import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import proxy from './proxy'

// Integration: the real proxy with a Host header, as Traefik forwards the apex.
const req = (path: string, host: string, init: { method?: string; headers?: Record<string, string> } = {}) =>
  new NextRequest(`http://${host}${path}`, { method: init.method, headers: { host, ...init.headers } })
const CANON = 'https://www.kefkenahsap.com'

describe('proxy on the apex host', () => {
  beforeEach(() => vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://www.kefkenahsap.com'))
  afterEach(() => vi.unstubAllEnvs())

  it('sends an old page straight to its new path on www (one hop)', async () => {
    const res = await proxy(req('/deck-ve-zeminler/?a=1', 'kefkenahsap.com'))
    expect(res.status).toBe(301)
    expect(res.headers.get('location')).toBe('https://www.kefkenahsap.com/tr/deck-ve-zeminler?a=1')
  })

  it('sends an unmapped old upload straight to 410, no hop', async () => {
    expect((await proxy(req('/wp-content/uploads/2099/01/none.jpg', 'kefkenahsap.com'))).status).toBe(410)
  })

  it('sends any other path to the same path on www', async () => {
    const res = await proxy(req('/tr/projeler?x=1', 'kefkenahsap.com'))
    expect(res.status).toBe(301)
    expect(res.headers.get('location')).toBe('https://www.kefkenahsap.com/tr/projeler?x=1')
  })

  it('leaves the www host alone: legacy still redirects relative to the request', async () => {
    const res = await proxy(req('/deck-ve-zeminler/', 'www.kefkenahsap.com'))
    expect(res.headers.get('location')).toBe('http://www.kefkenahsap.com/tr/deck-ve-zeminler')
  })

  it('does not redirect the healthcheck', async () => {
    expect((await proxy(req('/api/health', 'kefkenahsap.com'))).headers.get('location')).toBeNull()
  })

  it('keeps the legacy Cache-Control and answers a day-cacheable 301', async () => {
    expect((await proxy(req('/deck-ve-zeminler/', 'kefkenahsap.com'))).headers.get('cache-control')).toBe('public, max-age=86400')
  })

  it('handles the apex with a trailing dot', async () => {
    expect((await proxy(req('/deck-ve-zeminler/', 'kefkenahsap.com.'))).headers.get('location')).toBe(`${CANON}/tr/deck-ve-zeminler`)
  })

  it('uses 308 for non-GET/HEAD so the method survives', async () => {
    expect((await proxy(req('/tr/iletisim', 'kefkenahsap.com', { method: 'POST' }))).status).toBe(308)
    expect((await proxy(req('/tr/iletisim', 'kefkenahsap.com', { method: 'HEAD' }))).status).toBe(301)
  })

  it('ignores X-Forwarded-Host: only the Host header decides', async () => {
    const res = await proxy(req('/deck-ve-zeminler/', 'www.kefkenahsap.com', { headers: { 'x-forwarded-host': 'kefkenahsap.com' } }))
    expect(res.headers.get('location')).toBe('http://www.kefkenahsap.com/tr/deck-ve-zeminler') // relative to the request, not forced to https canonical
  })

  it('apex / goes to www /, and /?s= goes to the search page on www', async () => {
    expect((await proxy(req('/', 'kefkenahsap.com'))).headers.get('location')).toBe(`${CANON}/`)
    expect((await proxy(req('/?s=deck', 'kefkenahsap.com'))).headers.get('location')).toBe(`${CANON}/tr/ara?q=deck`)
  })
})

// A path that starts with two slashes or a backslash must never become another host.
describe.each([
  ['//evil.com/x', 'kefkenahsap.com'],
  ['/\\evil.com', 'kefkenahsap.com'],
  ['///evil.com', 'kefkenahsap.com'],
  ['//evil.com/x', 'www.kefkenahsap.com'],
  ['/\\evil.com', 'www.kefkenahsap.com'],
  ['///evil.com', 'www.kefkenahsap.com'],
])('no open redirect: %s on %s', (path, host) => {
  beforeEach(() => vi.stubEnv('NEXT_PUBLIC_SITE_URL', CANON))
  afterEach(() => vi.unstubAllEnvs())

  it('never leaves the site', async () => {
    const res = await proxy(req(path, host))
    const location = res.headers.get('location')
    if (location) expect(new URL(location, `http://${host}`).hostname).toMatch(/(^|\.)kefkenahsap\.com$|^localhost$/)
    if (host === 'kefkenahsap.com') expect(location!.startsWith(`${CANON}/`)).toBe(true)
  })
})

// #211: public pages are ISR; the proxy decides which requests reach the per-request copy and what a shared cache may keep.
describe('proxy and page caching', () => {
  const www = 'www.kefkenahsap.com'
  const rewrite = (res: Response) => {
    const to = res.headers.get('x-middleware-rewrite')
    return to ? new URL(to).pathname + new URL(to).search : null
  }
  afterEach(() => vi.unstubAllEnvs())

  it('sends a filter / no-JS page query to the per-request copy', async () => {
    expect(rewrite((await proxy(req('/tr/galeri?kategori=deck', www))))).toBe('/tr/_q/galeri?kategori=deck')
    expect(rewrite((await proxy(req('/en/gallery?sayfa=2&utm_source=x', www))))).toBe('/en/_q/galeri?sayfa=2&utm_source=x')
    expect(rewrite((await proxy(req('/tr/projeler?kategori=deck', www))))).toBe('/tr/_q/projeler?kategori=deck')
    expect(rewrite((await proxy(req('/tr/deck-ve-zeminler?sayfa=2', www))))).toBe('/tr/_q/deck-ve-zeminler?sayfa=2')
  })

  it('keeps tracking-only queries (and keys a route does not read) on the cached page', async () => {
    for (const path of ['/tr/galeri?utm_source=x', '/tr/galeri?gclid=1', '/tr/projeler?fbclid=1', '/tr/projeler?sayfa=2', '/tr/deck-ve-zeminler?kategori=x', '/tr/deck-ve-zeminler?preview=1']) {
      expect(rewrite((await proxy(req(path, www)))), path).toBeNull()
    }
  })

  it('answers 404 for the internal copy, however its name is escaped', async () => {
    for (const path of ['/tr/_q/galeri', '/tr/%5Fq/galeri', '/tr/%5fq/galeri', '/en/_q']) expect((await proxy(req(path, www))).status, path).toBe(404)
  })

  it('sends no Set-Cookie on pages, so a shared cache may keep them', async () => {
    for (const path of ['/tr', '/en/gallery', '/tr/galeri?kategori=deck']) expect((await proxy(req(path, www))).headers.get('set-cookie'), path).toBeNull()
  })

  it('marks pages private behind the development Basic auth gate', async () => {
    vi.stubEnv('SITE_ENV', 'development')
    vi.stubEnv('SITE_BASIC_AUTH', 'u:p')
    const auth = { authorization: `Basic ${btoa('u:p')}` }
    for (const path of ['/tr', '/tr/galeri?kategori=deck']) expect((await proxy(req(path, www, { headers: auth }))).headers.get('cache-control'), path).toBe('private, no-store')
  })

  it('leaves Cache-Control to Next when no gate is set', async () => {
    expect((await proxy(req('/tr', www))).headers.get('cache-control')).toBeNull()
  })
})

// #279: the proxy reads the tombstone list from its own app (stubbed fetch) and answers in one hop.
describe('proxy and trashed/deleted photos', () => {
  const www = 'www.kefkenahsap.com'
  const KEY = 'korkuluk-ve-cit/11882343_1009808595730406_176508733124819445_o-1.webp'
  const PERGOLA = 'pergola-ve-kamelyalar/12841420_1111882232189708_534685595679533990_o.webp'
  const list = {
    bySeedKey: {
      [KEY]: { status: 301, targets: { tr: '/tr/korkuluk-ve-cit', en: '/en/railings' } },
      [PERGOLA]: { status: 302, targets: { tr: '/tr/pergola-ve-kamelyalar', en: '/en/pergolas' } },
    },
    bySlug: { 'teras-ahsap-pergola-sundurma': { status: 302, targets: { tr: '/tr/pergola-ve-kamelyalar', en: '/en/pergolas' } } },
  }
  const fetchMock = vi.fn(async () => Response.json(list))
  beforeEach(() => {
    vi.stubEnv('INTERNAL_API_TOKEN', 'proxy-test-token')
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('a deleted photo: upload size variant and attachment page → the category page in one cacheable 301', async () => {
    for (const path of ['/wp-content/uploads/2015/09/11882343_1009808595730406_176508733124819445_o-1-1024x683.jpg', '/korkuluk-ve-cit/11882343_1009808595730406_176508733124819445_o-4/']) {
      const res = await proxy(req(path, www))
      expect(res.status, path).toBe(301)
      expect(res.headers.get('location'), path).toBe(`http://${www}/tr/korkuluk-ve-cit`)
      expect(res.headers.get('cache-control'), path).toBe('public, max-age=86400')
    }
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/media\/tombstones$/)
    expect(new Headers(init.headers).get('x-internal-token')).toBe('proxy-test-token')
  })

  it('a trashed photo: 302 that nothing may keep, also for its gallery page in another locale', async () => {
    for (const [path, to] of [
      ['/wp-content/uploads/2015/09/12841420_1111882232189708_534685595679533990_o.jpg', '/tr/pergola-ve-kamelyalar'],
      ['/en/gallery/teras-ahsap-pergola-sundurma', '/en/pergolas'],
    ]) {
      const res = await proxy(req(path!, www))
      expect(res.status, path).toBe(302)
      expect(new URL(res.headers.get('location')!).pathname, path).toBe(to)
      expect(res.headers.get('cache-control'), path).toBe('private, no-store')
    }
  })

  it('the apex host gets the same single hop to the canonical host', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', CANON)
    const res = await proxy(req('/korkuluk-ve-cit/11882343_1009808595730406_176508733124819445_o-4/', 'kefkenahsap.com'))
    expect(res.headers.get('location')).toBe(`${CANON}/tr/korkuluk-ve-cit`)
    const page = await proxy(req('/en/gallery/teras-ahsap-pergola-sundurma', 'kefkenahsap.com'))
    expect([page.status, page.headers.get('location')]).toEqual([302, `${CANON}/en/pergolas`])
  })

  it('development Basic auth gate: the self-fetch passes only with the right token', async () => {
    vi.stubEnv('SITE_ENV', 'development')
    vi.stubEnv('SITE_BASIC_AUTH', 'u:p')
    expect((await proxy(req('/api/media/tombstones', '127.0.0.1:3000', { headers: { 'x-internal-token': 'proxy-test-token' } }))).status).toBe(200)
    expect((await proxy(req('/api/media/tombstones', '127.0.0.1:3000', { headers: { 'x-internal-token': 'wrong' } }))).status).toBe(401)
    expect((await proxy(req('/api/media/tombstones', '127.0.0.1:3000'))).status).toBe(401)
  })
})
