// Fotoğraflardan proje (#299, karar 75): a künye value is written only when the narration says it. Pure, no Payload.
import { Maybe } from 'tsentials/maybe'

import type { ProjectFacts } from '@/ai/prompts/draftProject'

export type FactKey = keyof ProjectFacts
export const FACT_KEYS: FactKey[] = ['city', 'district', 'year', 'area', 'wood']
type AreaUnit = 'm2' | 'm' | 'piece'

// Case, possessive, plural and -lık endings (ı already folded to i), longest first; stripped while 3+ letters stay.
const SUFFIXES = [
  'ndaki', 'ndeki', 'daki', 'deki', 'taki', 'teki', 'ndan', 'nden', 'yla', 'yle', 'lar', 'ler', 'lik', 'luk', 'lük',
  'nin', 'nun', 'nün', 'dan', 'den', 'tan', 'ten', 'nda', 'nde', 'da', 'de', 'ta', 'te', 'in', 'un', 'ün',
  'yi', 'yu', 'yü', 'ya', 'ye', 'la', 'le', 'i', 'u', 'ü', 'a', 'e',
]

function stem(word: string): string {
  for (let changed = true; changed; ) {
    changed = false
    const s = SUFFIXES.find((x) => word.endsWith(x) && word.length - x.length >= 3)
    if (s) [word, changed] = [word.slice(0, -s.length), true]
  }
  return word
}

/**
 * Stems of a phrase: NFC, Turkish lower case with ı folded to i (a Latin capital I in "Ireko"/"Ipe" lowers to ı), each
 * word cut at its apostrophe (Beykoz'da → beykoz), endings dropped.
 */
const stems = (s: string) =>
  s
    .normalize('NFC')
    .toLocaleLowerCase('tr-TR')
    .replaceAll('ı', 'i')
    .split(/\s+/)
    .map((w) => w.split(/['’‘`]/)[0]!)
    .flatMap((w) => w.split(/[^\p{L}\p{N}]+/u))
    .filter(Boolean)
    .map((w) => (/^\d/.test(w) ? w : stem(w)))

/** Whole-word, in-order containment: "Ada" is not in "Adana". */
const contains = (hay: string[], needle: string[]) =>
  needle.length > 0 && hay.some((_, i) => needle.every((n, j) => hay[i + j] === n))

export const valueInSource = (value: string, source: string) => contains(stems(source), stems(value))
export const sourceInText = (source: string, text: string) => contains(stems(text), stems(source))

const UNIT: Record<AreaUnit, RegExp> = {
  m2: /m²|m2\b|metre ?kare|metrekare/u,
  m: /\d\s*m\b(?![²2])|\bmetre\b(?! ?kare)/u,
  piece: /\badet\b|\btane\b/u,
}
// Turkish numbers: a dot before exactly three digits groups thousands (1.200 = 1200), a comma is the decimal point.
const numbers = (s: string) =>
  [...s.matchAll(/\d+(?:[.,]\d+)*/g)].map((m) => Number(m[0].replace(/\.(?=\d{3}(?!\d))/g, '').replace(',', '.')))
const areaLabel = (value: number, unit: AreaUnit) => `${value} ${{ m2: 'm²', m: 'metre', piece: 'adet' }[unit]}`

const LABEL: Record<FactKey, string> = { city: 'İl', district: 'İlçe', year: 'Yıl', area: 'Alan', wood: 'Ahşap türü' }

export type CheckedFact = { value: string | number; unit?: AreaUnit; source: string }
export type FactQuestion = { field: FactKey; suggested: string; source: string | null; text: string }
export type ProjectFactData = { city?: string; district?: string; year?: number; areaValue?: number; areaUnit?: AreaUnit; woodSpecies?: number[] }

/**
 * The model's künye against the narration (karar 75): a value is kept only when its source phrase is in the narration
 * and says that value. Anything else is not written: it becomes a question with the suggested value ("İlçe “Beykoz”
 * olarak yazılsın mı?"), written only if the person says yes. A wood is kept only as an existing wood tag. `missing`:
 * fields with neither a value nor a question.
 */
export function checkFacts(facts: ProjectFacts, narration: string, woodTags: { id: number; name: string }[]) {
  const checked = {} as Record<FactKey, Maybe<CheckedFact & { tagId?: number }>>
  const questions: FactQuestion[] = []
  for (const key of FACT_KEYS) {
    const f = facts[key]
    checked[key] = Maybe.none()
    if (!f) continue
    const said = sourceInText(f.source, narration)
    let ok = said
    let value: string | number = f.value
    let tagId: number | undefined
    if (key === 'year') ok &&= stems(f.source).includes(String(f.value))
    else if (key === 'area') {
      const a = f as NonNullable<ProjectFacts['area']>
      ok &&= numbers(a.source).includes(a.value) && UNIT[a.unit].test(a.source.normalize('NFC').toLocaleLowerCase('tr-TR'))
    } else {
      ok &&= valueInSource(String(f.value), f.source)
      if (key === 'wood') {
        const tag = woodTags.find((t) => stems(t.name).join(' ') === stems(String(f.value)).join(' '))
        ok &&= Boolean(tag)
        if (tag) [value, tagId] = [tag.name, tag.id]
      }
    }
    const unit = key === 'area' ? (f as NonNullable<ProjectFacts['area']>).unit : undefined
    if (ok) {
      checked[key] = Maybe.some({ value, ...(unit ? { unit } : {}), source: f.source, ...(tagId ? { tagId } : {}) })
      continue
    }
    const suggested = unit ? areaLabel(Number(f.value), unit) : String(f.value)
    const where = said ? `Anlatımda: “${f.source}”.` : 'Anlatımda geçmiyor.'
    questions.push({ field: key, suggested, source: said ? f.source : null, text: `${LABEL[key]} “${suggested}” olarak yazılsın mı? ${where}` })
  }

  const data: ProjectFactData = {}
  const shown: Partial<Record<FactKey, CheckedFact>> = {}
  for (const key of FACT_KEYS) {
    const m = checked[key]
    if (!Maybe.isSome(m)) continue
    const { tagId, ...fact } = m.value
    shown[key] = fact
    if (key === 'area') Object.assign(data, { areaValue: fact.value, areaUnit: fact.unit })
    else if (key === 'wood') data.woodSpecies = [tagId!]
    else Object.assign(data, { [key]: fact.value })
  }
  const missing = FACT_KEYS.filter((k) => !Maybe.isSome(checked[k]) && !questions.some((q) => q.field === k))
  return { data, facts: shown, questions, missing }
}
