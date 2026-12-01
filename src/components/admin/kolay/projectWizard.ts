// #301: pure helpers for the "Fotoğraflardan proje" screen (client side).
import type { FactKey } from '@/ai/project/sourceMatch'

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type Unit = '' | 'm2' | 'm' | 'piece'

export type ProjectDraftInput = { narration: string; mediaIds: number[] }
/** The künye as the form holds it: text inputs, '' is empty. `wood` is a wood tag id. */
export type FactForm = { city: string; district: string; year: string; areaValue: string; areaUnit: Unit; wood: string }

export const PROJECT_DRAFT_KEY = 'kp-yeni-proje'
export const EMPTY_FORM: FactForm = { city: '', district: '', year: '', areaValue: '', areaUnit: '', wood: '' }
const EMPTY: ProjectDraftInput = { narration: '', mediaIds: [] }
const isId = (id: unknown): id is number => Number.isSafeInteger(id) && (id as number) > 0

/** The unsent input (PLAN §15.3: localStorage, try/catch), so a reload or a dropped session loses nothing. */
export function readProjectDraft(store: Store): ProjectDraftInput {
  try {
    const d = JSON.parse(store.getItem(PROJECT_DRAFT_KEY) ?? 'null') as Partial<Record<keyof ProjectDraftInput, unknown>> | null
    if (!d || typeof d !== 'object') return EMPTY
    return { narration: typeof d.narration === 'string' ? d.narration : '', mediaIds: Array.isArray(d.mediaIds) ? d.mediaIds.filter(isId) : [] }
  } catch {
    return EMPTY
  }
}

export function writeProjectDraft(store: Store, d: ProjectDraftInput): void {
  try {
    if (!d.narration.trim() && !d.mediaIds.length) store.removeItem(PROJECT_DRAFT_KEY)
    else store.setItem(PROJECT_DRAFT_KEY, JSON.stringify(d))
  } catch {
    // Private window or blocked storage: the wizard still works, it just forgets on reload.
  }
}

/** `?foto=5,3,7` (Fotoğraflar "Bu fotoğraflardan proje") → unique ids in picked order, at most `max`. */
export function picksFromParam(v: string | string[] | undefined, max: number): number[] {
  if (typeof v !== 'string') return []
  const ids = v.split(',').map((s) => (/^[1-9]\d*$/.test(s.trim()) ? Number(s.trim()) : NaN)).filter(isId)
  return [...new Set(ids)].slice(0, max)
}

const fold = (s: string) => s.normalize('NFC').toLocaleLowerCase('tr-TR').trim()
const UNIT_OF: Record<string, Unit> = { 'm²': 'm2', metre: 'm', adet: 'piece' }

/**
 * "Evet" on a question: the job's suggestion (checkFacts writes areas as "40 m²", "12.5 metre", "3 adet") as form
 * values. A wood only as an existing wood tag; with none there is nothing to say yes to.
 */
export function answerOf(field: FactKey, suggested: string, woods: { id: number; name: string }[]): Partial<FactForm> | undefined {
  if (field === 'area') {
    const m = /^(\d+(?:\.\d+)?) (m²|metre|adet)$/.exec(suggested.trim())
    return m ? { areaValue: m[1]!, areaUnit: UNIT_OF[m[2]!]! } : undefined
  }
  if (field === 'wood') {
    const tag = woods.find((t) => fold(t.name) === fold(suggested))
    return tag ? { wood: String(tag.id) } : undefined
  }
  return { [field]: suggested.trim() }
}

type Rel = number | { id: number } | null | undefined
type DraftFacts = { city?: string | null; district?: string | null; year?: number | null; areaValue?: number | null; areaUnit?: string | null; woodSpecies?: Rel[] | null }

/** The künye the job wrote (sourced values only) as the form's starting point. */
export function formFromDraft(p: DraftFacts): FactForm {
  const wood = (p.woodSpecies ?? []).map((w) => (typeof w === 'object' && w ? w.id : w)).find(isId)
  return {
    city: p.city ?? '',
    district: p.district ?? '',
    year: p.year ? String(p.year) : '',
    areaValue: typeof p.areaValue === 'number' ? String(p.areaValue) : '',
    areaUnit: p.areaValue != null && (p.areaUnit === 'm2' || p.areaUnit === 'm' || p.areaUnit === 'piece') ? p.areaUnit : '',
    wood: wood ? String(wood) : '',
  }
}

// Turkish numbers as #299 reads them: a dot before exactly three digits groups thousands, a comma is the decimal point.
const trNumber = (s: string) => (/^\d+(?:[.,]\d+)*$/.test(s) ? Number(s.replace(/\.(?=\d{3}(?!\d))/g, '').replace(',', '.')) : NaN)

/** What stops the save on the client, so a typo is never sent as an empty (null) value. */
export function factsProblem(f: FactForm): string | undefined {
  if (f.year.trim() && !/^\d{1,4}$/.test(f.year.trim())) return 'Yılı rakamla yazın.'
  if (!f.areaValue.trim()) return undefined
  if (Number.isNaN(trNumber(f.areaValue.trim()))) return 'Alanı rakamla yazın.'
  if (!f.areaUnit) return 'Alan için birim seçin (m², metre ya da adet).'
}

/** The form as the save body's `facts`: a blank field is null (no claim when unknown); the server checks the ranges. */
export function factsBody(f: FactForm) {
  const text = (s: string) => s.trim() || null
  const num = (s: string) => (s.trim() ? trNumber(s.trim()) : null)
  const areaValue = num(f.areaValue)
  return {
    city: text(f.city),
    district: text(f.district),
    year: num(f.year),
    areaValue,
    areaUnit: areaValue === null ? null : f.areaUnit || null,
    woodSpecies: f.wood ? [Number(f.wood)] : [],
  }
}

/** ↑/↓: swaps with the neighbour; a move past either end changes nothing. */
export function moveItem<T>(list: readonly T[], i: number, dir: -1 | 1): T[] {
  const j = i + dir
  if (j < 0 || j >= list.length) return [...list]
  const next = [...list]
  ;[next[i], next[j]] = [next[j]!, next[i]!]
  return next
}
