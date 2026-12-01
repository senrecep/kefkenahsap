import { CATEGORY_RENAMES } from '@/seed/categories'
import { fileKey } from '@/seed/order'

/** `seedKey` names the photo for good; `file` (CDN) and `slug` (gallery) are refreshed from it (retarget.ts). */
export type LegacyMaps = {
  /** "YYYY/MM/<fileKey>" of the WP original → the photo's current CDN file */
  media: Record<string, { file: string; seedKey: string }>
  /** WP attachment page pathname → the photo's gallery slug (its SEO file name, which may differ from the CDN file) */
  attachments: Record<string, { slug: string; seedKey: string }>
  /** Every attachment page the old site had ("/…/" form); unmapped ones answer 410 */
  attachmentPaths: ReadonlySet<string>
}
/** #279: a trashed (302) or deleted (301) photo → its category page per locale (else that locale's gallery). */
export type Tombstone = { status: 301 | 302; targets: Record<string, string> }
/** By seedKey for the old WP URLs, by gallery slug (seoFilename) for the photo's own page. */
export type Tombstones = { bySeedKey: Record<string, Tombstone>; bySlug: Record<string, Tombstone> }
export type LegacyResult = { kind: 'redirect'; status: 301 | 302; location: string } | { kind: 'gone' } | { kind: 'pass' }

// Old WordPress pages → new TR paths (TR slugs were kept on purpose). A renamed category's WP page goes to its new TR
// path; until categories-rename.ts has run, the category page sends that on to the old slug still live (#172).
const PAGES: Record<string, string> = {
  ...Object.fromEntries(CATEGORY_RENAMES.map(({ key, to }) => [key, `/tr/${to.tr}`])),
  'kefken-ahsap-dekorasyon': '/tr',
  'boya-tamir-ve-bakim': '/tr/boya-tamir-ve-bakim',
  'ciceklik-ve-oturma-grubu': '/tr/ciceklik-ve-oturma-grubu',
  'deck-ve-zeminler': '/tr/deck-ve-zeminler',
  'ireko-teak': '/tr/ireko-teak',
  'kapi-dolap-ve-seperator': '/tr/kapi-dolap-ve-seperator',
  'kopru-ve-iskele': '/tr/kopru-ve-iskele',
  'korkuluk-ve-cit': '/tr/korkuluk-ve-cit',
  merdivenler: '/tr/merdivenler',
  'mobilya-ve-cila': '/tr/mobilya-ve-cila',
  'pergola-ve-kamelyalar': '/tr/pergola-ve-kamelyalar',
  hakkimizda: '/tr/hakkimizda',
  hizmetlerimiz: '/tr/hizmetlerimiz',
  iletisim: '/tr/iletisim',
  referanslar: '/tr/referanslar',
}
/** #281: does an old WP page 301 to `/tr/<trSlug>`? Trashing that category turns the old address into a 404 (warned). */
export const isLegacyPageTarget = (trSlug: string) => Object.values(PAGES).includes(`/tr/${trSlug}`)
const GONE = /^\/(wp-admin|wp-includes|wp-json|wp-content\/(?!uploads\/)|category|author|tag|comments)(\/|$)|^\/(wp-login|xmlrpc|wp-cron)\.php$/
const UPLOAD = /^\/wp-content\/uploads\/(\d{4})\/(\d{2})\/([^/]+)$/
const UPLOADS_ANY = /^\/wp-content\/uploads\//

const decode = (p: string) => {
  try {
    return decodeURIComponent(p).normalize('NFC')
  } catch {
    return p.normalize('NFC')
  }
}
const redirect = (location: string): LegacyResult => ({ kind: 'redirect', status: 301, location })
// Old WP site was Turkish only, so its URLs land on the Turkish target.
const toTomb = (t: Tombstone | undefined, locale = 'tr'): LegacyResult | undefined => {
  const location = t?.targets[locale]
  return location ? { kind: 'redirect', status: t.status, location } : undefined
}

const uploadHit = (path: string, maps: LegacyMaps) => {
  const upload = UPLOAD.exec(path)
  return upload ? { hit: maps.media[`${upload[1]}/${upload[2]}/${fileKey(upload[3]!)}`] } : undefined
}
// WordPress matched slugs case-insensitively (/Deck-ve-Zeminler/ worked), so we do too.
const trimmedOf = (path: string) => path.replace(/^\/+|\/+$/g, '').toLowerCase()
const gallerySlug = (path: string, galleryPaths: Record<string, string>) => {
  const m = /^\/([^/]+)(\/[^/]+)\/([^/]+)$/.exec(path)
  return m && galleryPaths[m[1]!] === m[2] ? { locale: m[1]!, slug: m[3]! } : undefined
}

/** #279: does this URL depend on the tombstone list (a mapped upload or attachment page, or a gallery photo page)? */
export function tombstoneCandidate(pathname: string, maps: LegacyMaps, galleryPaths: Record<string, string>): boolean {
  const path = decode(pathname)
  return Boolean(uploadHit(path, maps)?.hit || maps.attachments[`/${trimmedOf(path)}/`] || gallerySlug(path, galleryPaths))
}

/** `/<locale>/<localized galeri>/<slug>` of a trashed or deleted photo → its target in that locale. */
export function resolveTrashedPhoto(pathname: string, galleryPaths: Record<string, string>, tombstones: Tombstones): LegacyResult {
  const g = gallerySlug(decode(pathname), galleryPaths)
  return (g && toTomb(tombstones.bySlug[g.slug], g.locale)) ?? { kind: 'pass' }
}

/** One-hop decision for any URL of the old WordPress site (PLAN §5.2). Pure: maps and CDN base are passed in. */
export function resolveLegacy(pathname: string, search: string, maps: LegacyMaps, mediaBase: string, tombstones?: Tombstones): LegacyResult {
  const path = decode(pathname)
  // Before the map hit: a deleted photo's CDN file is gone, and its gallery page would be a second hop.
  const tomb = (seedKey: string) => toTomb(tombstones?.bySeedKey[seedKey])

  const upload = uploadHit(path, maps)
  if (upload) {
    const { hit } = upload
    return hit ? (tomb(hit.seedKey) ?? redirect(`${mediaBase}/${hit.file}`)) : { kind: 'gone' }
  }
  // Theme/plugin assets (e.g. uploads/revslider/…) and other retired WP paths.
  if (UPLOADS_ANY.test(path) || GONE.test(path)) return { kind: 'gone' }

  if (path === '/' || path === '') {
    const s = new URLSearchParams(search).get('s')
    return s ? redirect(`/tr/ara?q=${encodeURIComponent(s)}`) : { kind: 'pass' }
  }
  if (/^\/feed\/?$/i.test(path)) return redirect('/tr')

  const trimmed = trimmedOf(path)
  if (PAGES[trimmed]) return redirect(PAGES[trimmed] + search)
  const withSlash = `/${trimmed}/`
  const hit = maps.attachments[withSlash]
  if (hit) return tomb(hit.seedKey) ?? redirect(`/tr/galeri/${hit.slug}`)
  if (maps.attachmentPaths.has(withSlash)) return { kind: 'gone' }
  return { kind: 'pass' }
}
