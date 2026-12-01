import type { CollectionSlug, PayloadRequest } from 'payload'
import { Result, ResultAsync } from 'tsentials/result'
import { Err } from 'tsentials/errors'

import { routing } from '@/i18n/routing'
import { CATEGORY_RENAMES } from '@/seed/categories'

// Fixed route segments (TR internal + translated public paths): a category slug may not shadow them. Nor may a new
// category take an old slug of a renamed one (#172): those URLs redirect to the renamed category.
export const RESERVED_CATEGORY_SLUGS: ReadonlySet<string> = new Set([
  ...Object.entries(routing.pathnames)
    .flatMap(([internal, p]) => [internal, ...(typeof p === 'string' ? [] : Object.values(p))].map((x) => x.split('/')[1]!))
    .filter((seg) => seg && !seg.startsWith('[')), // '/' and dynamic segments are not reserved words
  'admin',
  'api',
  'wp-content',
  ...CATEGORY_RENAMES.flatMap((r) => Object.values(r.from)),
])

const TR_MAP: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', ß: 'ss' }
// Russian → Latin (BGN/PCGN-style, no diacritics): ru titles get readable ASCII slugs too.
const RU_MAP: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
}

// Arabic → Latin consonants (#156): short vowels are unwritten, so `ardyat-khshbya` rather than a scholarly romanization.
// Crude but Latin: an ar title alone now gives a live slug (the AI translation fills only the title); an editor may enter a
// nicer one by hand. ع and hamza carriers drop; harakat, shadda and tatweel vanish; Arabic-Indic digits become ASCII.
const AR_MAP: Record<string, string> = {
  ا: 'a', أ: 'a', إ: 'i', آ: 'a', ٱ: 'a', ب: 'b', ت: 't', ث: 'th', ج: 'j', ح: 'h', خ: 'kh', د: 'd', ذ: 'dh', ر: 'r', ز: 'z',
  س: 's', ش: 'sh', ص: 's', ض: 'd', ط: 't', ظ: 'z', ع: '', غ: 'gh', ف: 'f', ق: 'q', ك: 'k', ل: 'l', م: 'm', ن: 'n', ه: 'h',
  ة: 'a', و: 'w', ؤ: '', ي: 'y', ى: 'a', ئ: '', ء: '', پ: 'p', چ: 'ch', ڤ: 'v', گ: 'g', ک: 'k', ی: 'y',
}
const arabic = (s: string) =>
  s
    .normalize('NFKC') // presentation forms (ﻻ) → base letters
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // harakat, superscript alef, tatweel
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u0600-\u06FF]/g, (c) => AR_MAP[c] ?? ' ')

// German spelling for umlauts in a de text (Über → ueber); elsewhere ö/ü are Turkish letters (o/u).
const DE_MAP: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue' }

/** URL/file slug from Turkish, English, German (pass locale 'de' for ae/oe/ue), Russian or Arabic text: ASCII, lowercase, dash-separated, cut at a word boundary. */
export function slugify(input: string, maxLength = 80, locale?: string): Result<string> {
  const lower = input.toLocaleLowerCase(locale === 'de' ? 'de-DE' : 'tr-TR')
  const ascii = arabic(locale === 'de' ? lower.replace(/[äöü]/g, (c) => DE_MAP[c]!) : lower)
    .replace(/[çğıöşüß]/g, (c) => TR_MAP[c] ?? c)
    .replace(/[а-яё]/g, (c) => RU_MAP[c] ?? c)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
  const words = ascii.split(/[^a-z0-9]+/).filter(Boolean)
  let out = ''
  for (const w of words) {
    const next = out ? `${out}-${w}` : w
    if (next.length > maxLength) break
    out = next
  }
  // A single word longer than maxLength is truncated rather than dropped.
  if (!out && words[0]) out = words[0].slice(0, maxLength)
  return Result.successIf(out.length > 0, out, Err.validation('Slug.Empty', 'Text produced an empty slug'))
}

/** #283: `base`, or the first of `base-2`, `base-3`… that is not in `taken`, cut to `maxLength`. */
export function nextFreeSlug(base: string, taken: Iterable<string>, maxLength = 80): string {
  const used = new Set(taken)
  if (!used.has(base)) return base
  for (let n = 2; ; n++) {
    const suffix = `-${n}`
    const candidate = `${base.slice(0, maxLength - suffix.length).replace(/-+$/, '')}${suffix}`
    if (!used.has(candidate)) return candidate
  }
}

/**
 * #283: the slug a new doc can take in `locale`. Counts docs in the trash too (`trash: true`): the unique index keeps a
 * trashed doc's slug for its 7 days. The wizard and the agent suggest the result (`-2`) instead of failing on save.
 */
export function availableSlug(a: { req: PayloadRequest; collection: CollectionSlug; locale: string; base: string }): ResultAsync<string> {
  return ResultAsync.try(
    async () => {
      const { docs } = await a.req.payload.find({
        collection: a.collection,
        locale: a.locale as never,
        fallbackLocale: false,
        trash: true,
        pagination: false,
        depth: 0,
        select: { slug: true } as never,
        where: { slug: { like: a.base } },
        req: { ...a.req }, // the Local API writes locale/fallbackLocale onto req
      })
      return nextFreeSlug(a.base, docs.map((d) => (d as { slug?: string | null }).slug ?? ''))
    },
    (e) => Err.unexpected('Slug.LookupFailed', String((e as Error)?.message ?? e)),
  )
}
