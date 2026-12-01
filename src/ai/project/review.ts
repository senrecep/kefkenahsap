// Fotoğraflardan proje (#301): the "Taslağı kaydet" body, checked apart from Payload.
import { Err } from 'tsentials/errors'
import { Result } from 'tsentials/result'

import { positiveId } from '@/ai/guard'

const UNITS = ['m2', 'm', 'piece'] as const
type Unit = (typeof UNITS)[number]
// The same limits as the Projects form (year min/max) and the draftProject schema (60-char place names).
const YEAR = { min: 1980, max: 2100 }
const PLACE_MAX = 60

export type ProjectSave = {
  city: string | null
  district: string | null
  year: number | null
  areaValue: number | null
  areaUnit: Unit | null
  woodSpecies: number[]
  gallery: number[]
  cover: number | null
  tags: number[]
}

const bad = (code: string, detail: string) => Result.failure<ProjectSave>(Err.validation(code, detail))
const ids = (v: unknown): number[] | undefined => {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v)) return undefined
  const out = v.map((x) => (typeof x === 'number' ? positiveId(x) : undefined))
  return out.some((x) => x === undefined) || new Set(out).size !== out.length ? undefined : (out as number[])
}
const place = (v: unknown) => (typeof v === 'string' ? v.trim() || null : v == null ? null : undefined)

/**
 * POST /api/ai/runs/:id/save for a project run. The künye is what the person confirmed, corrected or answered; a
 * skipped or blank field is written empty, never guessed. The gallery may lose photos or change order but takes no
 * photo the draft did not have; the cover is one of them. Only these keys are read, so a price, a testimonial or a
 * `_status` in the body never reaches the draft.
 */
export function parseProjectSave(body: unknown, draft: { gallery: number[] }): Result<ProjectSave> {
  const b = (body ?? {}) as Record<string, unknown>
  const f = (typeof b.facts === 'object' && b.facts ? b.facts : {}) as Record<string, unknown>

  const gallery = ids(b.gallery)
  const tags = ids(b.tags)
  const woodSpecies = ids(f.woodSpecies)
  if (!gallery?.length) return gallery ? bad('Wizard.PhotosRequired', 'empty gallery') : bad('Wizard.BadRequest', 'bad gallery')
  if (!tags || !woodSpecies) return bad('Wizard.BadRequest', 'bad tag ids')
  if (gallery.some((id) => !draft.gallery.includes(id))) return bad('Wizard.BadRequest', 'gallery photo not in the draft')
  const cover = b.cover == null ? null : positiveId(b.cover)
  if (cover === undefined || (cover !== null && !gallery.includes(cover))) return bad('Wizard.BadRequest', 'cover not in the gallery')

  const city = place(f.city)
  const district = place(f.district)
  if (city === undefined || district === undefined || (city?.length ?? 0) > PLACE_MAX || (district?.length ?? 0) > PLACE_MAX)
    return bad('Wizard.BadFact', 'bad place')
  const year = f.year ?? null
  if (year !== null && (!Number.isInteger(year) || (year as number) < YEAR.min || (year as number) > YEAR.max)) return bad('Wizard.BadFact', 'bad year')
  const areaValue = f.areaValue ?? null
  const areaUnit = f.areaUnit ?? null
  if (areaValue !== null && (typeof areaValue !== 'number' || !Number.isFinite(areaValue) || areaValue <= 0)) return bad('Wizard.BadFact', 'bad area')
  if (areaUnit !== null && !UNITS.includes(areaUnit as Unit)) return bad('Wizard.BadFact', 'bad unit')
  if ((areaValue === null) !== (areaUnit === null)) return bad('Wizard.BadFact', 'area without its unit')

  return Result.success({
    city,
    district,
    year: year as number | null,
    areaValue: areaValue as number | null,
    areaUnit: areaUnit as Unit | null,
    woodSpecies,
    gallery,
    cover,
    tags,
  })
}
