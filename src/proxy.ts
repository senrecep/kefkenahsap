import createMiddleware from 'next-intl/middleware'
import { NextResponse, type NextRequest } from 'next/server'
import { fetchResult } from 'tsentials/http'
import { SystemDateTimeProvider } from 'tsentials/time'

import { routing } from './i18n/routing'
import { isAuthorized, isInternalToken } from './lib/http/basic-auth'
import attachments from './lib/legacy/attachment-map.json'
import media from './lib/legacy/media-map.json'
import attachmentPathList from './lib/legacy/wp-attachment-paths.json'
import { apexRedirectOrigin } from './lib/legacy/host'
import { resolveLegacy, resolveTrashedPhoto, tombstoneCandidate, type LegacyMaps, type LegacyResult, type Tombstones } from './lib/legacy/resolve'
import { createTombstoneCache } from './lib/legacy/tombstones'
import { queryRoute } from './lib/i18n/query-route'

const intl = createMiddleware(routing)

const legacyMaps: LegacyMaps = { media, attachments, attachmentPaths: new Set(attachmentPathList) }
const mediaBase = [process.env.MEDIA_PUBLIC_URL, process.env.S3_PREFIX].filter(Boolean).join('/')

// #279 (trash-2 §5): trashed/deleted photos, read from the app's own endpoint and kept in memory for 30 s. 127.0.0.1:
// behind the reverse proxy req.url carries the internal host. 500 ms timeout; a failure keeps the old list (fail open).
const TOMBSTONES_PATH = '/api/media/tombstones'
const galleryPaths = routing.pathnames['/galeri'] as Record<string, string>
const tombstoneCache = createTombstoneCache({
  load: () =>
    fetchResult.get<Tombstones>(`http://127.0.0.1:${process.env.PORT ?? 3000}${TOMBSTONES_PATH}`, {
      headers: { 'x-internal-token': process.env.INTERNAL_API_TOKEN ?? '' },
      timeout: 500,
      cache: 'no-store',
    }),
  clock: SystemDateTimeProvider,
  ttlMs: 30_000,
})
// Only URLs that depend on the list wait for it; without a configured token there is no list.
const tombstonesFor = (pathname: string) =>
  process.env.INTERNAL_API_TOKEN && tombstoneCandidate(pathname, legacyMaps, galleryPaths) ? tombstoneCache.get() : undefined

// Browsers keep a bare 301 forever; a day lets a corrected map take effect.
const legacyRedirect = (location: URL, status: 301 | 308) => {
  const res = NextResponse.redirect(location, status)
  res.headers.set('Cache-Control', 'public, max-age=86400')
  return res
}
// A trashed photo's 302 must not be kept anywhere: a restore shows at once (decision 88).
const legacyResponse = (legacy: Extract<LegacyResult, { kind: 'redirect' }>, base: string, permanent: 301 | 308) => {
  if (legacy.status === 301) return legacyRedirect(new URL(legacy.location, base), permanent)
  const res = NextResponse.redirect(new URL(legacy.location, base), 302)
  res.headers.set('Cache-Control', 'private, no-store')
  return res
}

export default async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl

  // The container healthcheck must work without credentials.
  if (pathname === '/api/health') return NextResponse.next()
  // The tombstone self-fetch (above) carries the internal token instead of Basic credentials; the endpoint checks it too.
  if (pathname === TOMBSTONES_PATH && isInternalToken(req.headers.get('x-internal-token'), process.env.INTERNAL_API_TOKEN)) return NextResponse.next()
  // Apex host: one hop to the final target on the canonical host (legacy target, 410, or the same path) (PLAN §5.1).
  const canonical = apexRedirectOrigin(req.headers.get('host'), process.env.NEXT_PUBLIC_SITE_URL)
  if (canonical) {
    // 308 keeps the method and body of a POST; GET/HEAD get the cacheable 301.
    const status = req.method === 'GET' || req.method === 'HEAD' ? 301 : 308
    const tombs = await tombstonesFor(pathname)
    const trashed = tombs ? resolveTrashedPhoto(pathname, galleryPaths, tombs) : undefined
    if (trashed?.kind === 'redirect') return legacyResponse(trashed, canonical, status)
    const legacy = resolveLegacy(pathname, req.nextUrl.search, legacyMaps, mediaBase, tombs)
    if (legacy.kind === 'gone') return new NextResponse(null, { status: 410 })
    if (legacy.kind === 'redirect') return legacyResponse(legacy, canonical, status)
    // Set pathname/search on the canonical URL rather than resolving request input against it: "//evil.com/x" would become another host.
    const to = new URL(canonical)
    to.pathname = pathname.replace(/^\/{2,}/, '/')
    to.search = req.nextUrl.search
    return legacyRedirect(to, status)
  }

  // PWA manifests and icons hold no secrets; browsers fetch the manifest without credentials, so exempt them (installability on dev).
  if (pathname === '/admin.webmanifest' || pathname === '/site.webmanifest' || pathname.startsWith('/brand/pwa-')) return NextResponse.next()

  // The deployed development environment sits entirely behind HTTP Basic auth (pages, admin, API, files)
  // and fails closed when the credential is missing. SITE_BASIC_AUTH=off opens it on purpose (pages stay noindex).
  const basic = process.env.SITE_BASIC_AUTH
  if (process.env.SITE_ENV === 'development' && !basic) return new NextResponse('Not configured', { status: 503 })
  if (!isAuthorized(req.headers.get('authorization'), basic)) {
    return new NextResponse('Authentication required', {
      status: 401,
      headers: { 'WWW-Authenticate': 'Basic realm="kefkenahsap development", charset="UTF-8"' },
    })
  }

  // Payload admin/API: auth only, no locale handling.
  if (/^\/(admin|api)(\/|$)/.test(pathname)) return NextResponse.next()

  // Old WordPress URLs (incl. dotted ones like /wp-login.php): one hop to the new page/CDN file, or 410 (PLAN §5.2).
  // A trashed or deleted photo's old URLs and gallery page go to its category page instead (#279).
  const tombs = await tombstonesFor(pathname)
  const trashed = tombs ? resolveTrashedPhoto(pathname, galleryPaths, tombs) : undefined
  if (trashed?.kind === 'redirect') return legacyResponse(trashed, req.url, 301)
  const legacy = resolveLegacy(pathname, req.nextUrl.search, legacyMaps, mediaBase, tombs)
  if (legacy.kind === 'redirect') return legacyResponse(legacy, req.url, 301)
  if (legacy.kind === 'gone') return new NextResponse(null, { status: 410 })

  // Other files (robots.txt, sitemap.xml, icons): no locale handling.
  if (/\.[a-z0-9]+$/i.test(pathname)) return NextResponse.next()

  // A malformed percent-escape (e.g. /tr/projeler/%E0%A4%A) makes the locale middleware throw (500); it is a bad request.
  try {
    decodeURIComponent(pathname)
  } catch {
    return new NextResponse('Bad request', { status: 400 })
  }

  // `/` picks a language with content (src/app/route.ts), which next-intl's negotiation cannot know.
  if (pathname === '/') return NextResponse.next()

  const isLocalized = routing.locales.some((l) => pathname === `/${l}` || pathname.startsWith(`/${l}/`))
  if (isLocalized && pathname.length > 1 && pathname.endsWith('/')) {
    // Same safe construction as the apex branch: only the path changes, never the host.
    // A plain URL: NextURL.clone() re-applies the trailing slash on serialisation.
    const to = new URL(req.url)
    to.pathname = pathname.replace(/\/+$/, '')
    return NextResponse.redirect(to, 308)
  }

  // #211: a URL with a query string renders per request on the internal /_q copy of its route (src/lib/i18n/query-route.ts),
  // so the bare URL stays ISR. The copy itself is not a public URL.
  // Decoded: Next routes /tr/%5Fq/… to the same folder.
  if (/^\/[^/]+\/_q(\/|$)/.test(decodeURIComponent(pathname))) return new NextResponse('Not found', { status: 404 })
  // Behind the development Basic auth gate no shared cache (Cloudflare, proxies) may keep a page; Next's own ISR still does.
  const gated = (res: NextResponse) => {
    if (basic && basic !== 'off') res.headers.set('Cache-Control', 'private, no-store')
    return res
  }
  const queryTarget = queryRoute(pathname, req.nextUrl.searchParams)
  if (queryTarget) {
    const to = req.nextUrl.clone()
    to.pathname = queryTarget
    const headers = new Headers(req.headers)
    headers.set('X-NEXT-INTL-LOCALE', pathname.split('/')[1]!) // what next-intl's own rewrite passes on
    return gated(NextResponse.rewrite(to, { request: { headers } }))
  }

  const res = intl(req)
  // No locale Set-Cookie on pages (or the gallery feed): a shared cache skips any response that sets one (#211). The
  // remembered language for `/` (PLAN §5.1) is written by the language switcher instead.
  res.headers.delete('set-cookie')
  return gated(res)
}

export const config = {
  // Everything except Next's own static assets; admin/API/files only pass the auth gate (see above).
  matcher: ['/((?!_next/static|_next/image).*)'],
}
