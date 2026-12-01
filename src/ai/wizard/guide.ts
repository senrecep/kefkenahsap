// Rehber sihirbazı (#295): pure checks on the model output, before it becomes a draft.

export type PhotoCandidate = { id: number; status?: string | null; deletedAt?: string | null }

/** Photos the wizard may place: server candidates that are approved and not in the trash (karar 74). */
export const usablePhotoIds = (candidates: PhotoCandidate[]) =>
  new Set(candidates.filter((m) => m.status === 'approved' && !m.deletedAt).map((m) => m.id))

const IMAGE = /!\[([^\]]*)\]\(([^)]*)\)/g // any Markdown image, a superset of Payload's `![relationTo:id]()` upload placeholder
const PLACEHOLDER = /(!\[media:\d+\]\(\))/
const LINK = /(?<!!)\[([^\]]+)\]\([^)]*\)/g
const LIST_MARKER = /^\s*(?:[-*+]|\d+[.)])\s+/

/**
 * Body Markdown the converter may see: only `![media:N]()` with an allowed N survives (the AI makes no images); links
 * become their text; a photo inside a sentence moves to its own line, since Payload's upload transformer replaces the
 * whole paragraph it sits in. A list marker stays with the first text after the split. Table rows keep their photos in place.
 */
export function cleanBodyMarkdown(markdown: string, allowed: Set<number>): string {
  const keep = (m: string, alt: string, url: string) => (url === '' && /^media:\d+$/.test(alt) && allowed.has(Number(alt.slice(6))) ? m : '')
  // Until nothing changes: a removal can join leftovers into a new, unchecked `![media:N]()`.
  let md = markdown
  for (let prev = ''; prev !== md; ) {
    prev = md
    md = md.replace(LINK, '$1').replace(IMAGE, keep)
  }
  return md
    .split('\n')
    .map((line) => {
      if (!PLACEHOLDER.test(line) || line.trimStart().startsWith('|')) return line
      const marker = line.match(LIST_MARKER)?.[0] ?? ''
      const parts = line.slice(marker.length).split(PLACEHOLDER).map((p) => p.trim()).filter(Boolean)
      const text = parts.findIndex((p) => !PLACEHOLDER.test(p))
      if (text >= 0) parts[text] = marker + parts[text]
      return parts.join('\n\n')
    })
    .join('\n')
}

/** The model output with the cover, body photos and categories limited to what the server offered. */
export function cleanWizardGuide<T extends { bodyMarkdown: string; coverMediaId: number | null; relatedCategoryIds: number[] }>(
  output: T,
  offered: { photos: PhotoCandidate[]; categoryIds: number[] },
): T {
  const ok = usablePhotoIds(offered.photos)
  return {
    ...output,
    bodyMarkdown: cleanBodyMarkdown(output.bodyMarkdown, ok),
    coverMediaId: output.coverMediaId !== null && ok.has(output.coverMediaId) ? output.coverMediaId : null,
    relatedCategoryIds: output.relatedCategoryIds.filter((id) => offered.categoryIds.includes(id)),
  }
}

const NUM = String.raw`\d(?:[\d.,]*\d)?`
const CLAIM = new RegExp(String.raw`₺\s?${NUM}|${NUM}\s?(?:(?:bin|milyon)\s)?(?:TL(?![A-Za-zÇĞİÖŞÜçğıöşü])|₺)|\b(?:19|20)\d{2}\b(?!\s?(?:mm|cm|m|adet|kg)\b)`, 'g')

/**
 * Claims to warn about in the preview: a TL/₺ amount, or a year the input never gave. `input` is everything the model
 * saw (prompt, notes, site facts, today), so a year the editor wrote is not flagged.
 */
export function claimFlags(text: string, input: string): string[] {
  const found = [...text.matchAll(CLAIM)].map((m) => m[0]).filter((c) => !/^\d{4}$/.test(c) || !new RegExp(String.raw`\b${c}\b`).test(input))
  return [...new Set(found)]
}
